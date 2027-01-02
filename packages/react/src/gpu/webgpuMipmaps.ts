// Lazy WebGPU mipmap generator — compiles the downsample pipeline on first
// use, caches per-texture level views and bind groups, batches pending mip
// chains into the open render encoder, and exposes mip 0 until ready.
//
// The law: filtering in plain `rgba8unorm` preserves encoded premultiplied
// values (`decisions.md #48`). A texture stays on its level-0 view while its
// mip chain is queued or compiling, retires cleanly from `pendingMips` on
// resource retirement, and stays queued if a render aborts before submit.
//
// Ownership: `webgpu.ts` owns the device and frame submission; `gpuGeometry.ts`
// checks `isTextureMipsPending` when returning texture views.

import { GPU_SHADER_STAGE_FRAGMENT } from './gpuConstants'
import { gpuFrameEpoch, onGpuResourceRetire } from './gpuRetire'
import { setTextureMipsPending } from './surfaceTextureViews'

const MIPMAP_PASS_WGSL = /* wgsl */ `
struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vsMain(@builtin(vertex_index) vid: u32) -> VsOut {
  var pos = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var uv = array<vec2f, 3>(vec2f(0.0, 1.0), vec2f(2.0, 1.0), vec2f(0.0, -1.0));
  var out: VsOut;
  out.pos = vec4f(pos[vid], 0.0, 1.0);
  out.uv = uv[vid];
  return out;
}

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var tex: texture_2d<f32>;

@fragment
fn fsMain(@location(0) uv: vec2f) -> @location(0) vec4f {
  return textureSample(tex, samp, uv);
}
`

interface CachedMipChain {
  readonly mipCount: number
  readonly passes: readonly { readonly dstView: GPUTextureView; readonly bg: GPUBindGroup }[]
}

export interface MipmapGenerator {
  generate(texture: GPUTexture, mipCount: number, inRenderEncoder: boolean, withScope: (run: () => void) => void): void
  flushInto(encoder: GPUCommandEncoder): [GPUTexture, number][]
  settle(flushed: readonly [GPUTexture, number][], submitted: boolean): void
  dispose(): void
}

export function createMipmapGenerator(
  device: GPUDevice,
  isDisposed: () => boolean,
  onReadyPending: () => void,
  onError: (msg: string) => void,
): MipmapGenerator {
  let mipLayout: GPUBindGroupLayout | null = null
  let mipSampler: GPUSampler | null = null
  let mipPipeline: GPURenderPipeline | null = null
  let mipPipelinePromise: Promise<void> | null = null
  const mipCache = new WeakMap<GPUTexture, CachedMipChain>()
  const pendingMips = new Map<GPUTexture, number>()
  const stopRetireListener = onGpuResourceRetire(device, (resource) => {
    // SAFETY: pendingMips and mipCache are keyed by GPUTexture identity; non-texture resources are absent.
    const tex = resource as GPUTexture
    pendingMips.delete(tex)
    mipCache.delete(tex)
    setTextureMipsPending(tex, false)
  })

  const ensurePipeline = (): Promise<void> => {
    if (mipPipeline || isDisposed()) return Promise.resolve()
    mipPipelinePromise ??= (async () => {
      const layout = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPU_SHADER_STAGE_FRAGMENT, sampler: { type: 'filtering' } },
          { binding: 1, visibility: GPU_SHADER_STAGE_FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        ],
      })
      const mipModule = device.createShaderModule({ code: MIPMAP_PASS_WGSL })
      const pipeline = await device.createRenderPipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module: mipModule, entryPoint: 'vsMain' },
        fragment: { module: mipModule, entryPoint: 'fsMain', targets: [{ format: 'rgba8unorm' }] },
        primitive: { topology: 'triangle-list' },
      })
      if (isDisposed()) return
      mipLayout = layout
      mipSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
      mipPipeline = pipeline
      if (pendingMips.size > 0) onReadyPending()
    })().catch((err) => {
      mipPipelinePromise = null
      throw err
    })
    return mipPipelinePromise
  }

  const passesFor = (texture: GPUTexture, mipCount: number) => {
    if (!mipLayout || !mipSampler) return []
    const cached = mipCache.get(texture)
    if (cached && cached.mipCount === mipCount) return cached.passes
    const passes: { readonly dstView: GPUTextureView; readonly bg: GPUBindGroup }[] = []
    for (let level = 1; level < mipCount; level++) {
      // Filtering in plain rgba8unorm preserves encoded premultiplied values (decisions.md #48).
      const src = texture.createView({ format: 'rgba8unorm', baseMipLevel: level - 1, mipLevelCount: 1 })
      const dstView = texture.createView({ format: 'rgba8unorm', baseMipLevel: level, mipLevelCount: 1 })
      const bg = device.createBindGroup({
        layout: mipLayout,
        entries: [
          { binding: 0, resource: mipSampler },
          { binding: 1, resource: src },
        ],
      })
      passes.push({ dstView, bg })
    }
    mipCache.set(texture, { mipCount, passes })
    return passes
  }

  const encode = (encoder: GPUCommandEncoder, texture: GPUTexture, mipCount: number): void => {
    if (!mipPipeline) return
    for (const { dstView, bg } of passesFor(texture, mipCount)) {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: dstView, loadOp: 'clear', storeOp: 'store' }],
      })
      pass.setPipeline(mipPipeline)
      pass.setBindGroup(0, bg)
      pass.draw(3)
      pass.end()
    }
  }

  return {
    generate(texture, mipCount, inRenderEncoder, withScope) {
      if (mipCount <= 1 || isDisposed()) return
      if (!mipPipeline) {
        pendingMips.set(texture, mipCount)
        setTextureMipsPending(texture, true)
        void ensurePipeline().catch((err) => {
          onError(err instanceof Error ? err.message : String(err))
        })
        return
      }
      if (gpuFrameEpoch(device) >= 0 && !inRenderEncoder) {
        pendingMips.set(texture, mipCount)
        setTextureMipsPending(texture, true)
        return
      }
      withScope(() => {
        const encoder = device.createCommandEncoder()
        encode(encoder, texture, mipCount)
        device.queue.submit([encoder.finish()])
        pendingMips.delete(texture)
        setTextureMipsPending(texture, false)
      })
    },
    flushInto(encoder) {
      if (!mipPipeline || pendingMips.size === 0) return []
      const flushed = [...pendingMips.entries()]
      for (const [tex, mipCount] of flushed) {
        encode(encoder, tex, mipCount)
        setTextureMipsPending(tex, false)
      }
      return flushed
    },
    settle(flushed, submitted) {
      for (const [tex, mipCount] of flushed) {
        if (submitted) {
          if (pendingMips.get(tex) === mipCount) pendingMips.delete(tex)
        } else {
          setTextureMipsPending(tex, true)
        }
      }
    },
    dispose() {
      for (const [tex] of pendingMips) setTextureMipsPending(tex, false)
      pendingMips.clear()
      stopRetireListener()
    },
  }
}
