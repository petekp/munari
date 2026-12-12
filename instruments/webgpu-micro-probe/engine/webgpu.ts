// WebGPU-only micro-engine: device/swapchain, frame ring, mipmap generator,
// two-pass backdrop capture, and first-class swapchain receipts.

import type { Mat4 } from './math'
import {
  FRAME_UNIFORM_BYTES,
  type MicroDrawItem,
  type MicroRenderer,
} from './geometry'
import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_UNIFORM, GPU_SHADER_STAGE_FRAGMENT, GPU_SHADER_STAGE_VERTEX, GPU_TEXTURE_USAGE_COPY_DST, GPU_TEXTURE_USAGE_COPY_SRC, GPU_TEXTURE_USAGE_RENDER_ATTACHMENT, GPU_TEXTURE_USAGE_TEXTURE_BINDING } from '../../../packages/react/src/gpu/gpuConstants'

export {
  DEFAULT_UNLIT_SURFACE_WGSL,
  FRAME_UNIFORM_BYTES,
  SURFACE_WGSL_COMMON,
  createMicroMaterial,
  createMicroSurfaceTexture,
  createPlaneGeometry,
  deformMicroGeometry,
  type DeformedPoint,
  type MicroDrawItem,
  type MicroGeometry,
  type MicroMaterial,
  type MicroMaterialOptions,
  type MicroPassReceipt,
  type MicroRenderer,
  type MicroSurfaceTexture,
} from './geometry'

interface WindowWithWebGpuErrors extends Window {
  __microWebGpuErrors?: string[]
}

function recordWebGpuError(message: string, targetList?: string[]): void {
  targetList?.push(message)
  // SAFETY: attaching diagnostic validation list onto window for Puppeteer oracle checks.
  const win = window as WindowWithWebGpuErrors
  if (!win.__microWebGpuErrors) win.__microWebGpuErrors = []
  win.__microWebGpuErrors.push(message)
  console.error('[WebGPU validation]', message)
}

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

interface AdapterWithFallback extends GPUAdapter {
  readonly isFallbackAdapter?: boolean
}

function encodeDrawItem(
  pass: GPURenderPassEncoder,
  item: MicroDrawItem,
  dynamicOffset: number,
  backdropBindGroup: GPUBindGroup | null,
): number {
  if (!item.view || item.geometry.indexCount <= 0) return 0
  const pipe = item.material.pipelineFor(item.colorWrite)
  if (!pipe) return 0
  const bg = item.material.ensureBindGroup(item.view, item.sampler)
  if (!bg) return 0
  pass.setPipeline(pipe)
  if (item.material.usesDynamicFrameOffset) {
    pass.setBindGroup(0, bg, [dynamicOffset])
  } else {
    pass.setBindGroup(0, bg)
  }
  const extras = item.material.extraBindGroups?.()
  if (extras) {
    for (let i = 0; i < extras.length; i++) {
      pass.setBindGroup(i + 1, extras[i]!)
    }
  }
  if (item.material.needsBackdrop && backdropBindGroup) {
    pass.setBindGroup(2, backdropBindGroup)
  }
  pass.setVertexBuffer(0, item.geometry.posBuffer)
  pass.setVertexBuffer(1, item.geometry.uvBuffer)
  const locs = item.material.extraLocations
  if (locs) {
    for (let idx = 0; idx < locs.length; idx++) {
      const buf = item.geometry.extraBuffers.get(locs[idx]!)
      if (buf) pass.setVertexBuffer(2 + idx, buf)
    }
  } else {
    for (const [slot, buf] of item.geometry.extraBuffers) {
      pass.setVertexBuffer(slot, buf)
    }
  }
  pass.setIndexBuffer(item.geometry.indexBuffer, 'uint32')
  pass.drawIndexed(item.geometry.indexCount)
  return Math.floor(item.geometry.indexCount / 3)
}

function createFrameRing(device: GPUDevice) {
  const align = Math.max(256, device.limits.minUniformBufferOffsetAlignment || 256)
  const stride = Math.ceil(FRAME_UNIFORM_BYTES / align) * align
  let capacity = 32
  let buffer = device.createBuffer({
    size: stride * capacity,
    usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST,
  })
  const scratch = new Float32Array(FRAME_UNIFORM_BYTES / 4)

  return {
    stride,
    get buffer() {
      return buffer
    },
    ensureCapacity(draws: number) {
      if (draws <= capacity) return
      buffer.destroy()
      capacity = Math.max(draws, capacity * 2)
      buffer = device.createBuffer({
        size: stride * capacity,
        usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST,
      })
    },
    write(
      slot: number,
      mvp: Mat4,
      modelWorld: Mat4,
      size: readonly [number, number],
      radii: readonly [number, number, number, number],
    ) {
      scratch.set(mvp, 0)
      scratch.set(modelWorld, 16)
      scratch[32] = size[0]
      scratch[33] = size[1]
      scratch[34] = 0
      scratch[35] = 0
      scratch[36] = radii[0]
      scratch[37] = radii[1]
      scratch[38] = radii[2]
      scratch[39] = radii[3]
      device.queue.writeBuffer(buffer, slot * stride, scratch)
    },
    dispose() {
      buffer.destroy()
    },
  }
}

export async function createMicroRenderer(
  canvas: HTMLCanvasElement,
  onDeviceLost?: (reason: string) => void,
): Promise<MicroRenderer> {
  if (!navigator.gpu) throw new Error('WebGPU is not available in this browser')
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) throw new Error('No WebGPU adapter available')
  const maxTextureDimension2D = adapter.limits.maxTextureDimension2D
  const device = await adapter.requestDevice({
    requiredLimits: { maxTextureDimension2D },
  })
  const validationErrors: string[] = []
  device.addEventListener('uncapturederror', (event) => {
    const msg = event.error?.message ?? String(event.error)
    recordWebGpuError(msg, validationErrors)
  })

  const info = adapter.info
  // SAFETY: older WebGPU typings omit `isFallbackAdapter` on GPUAdapter even after `in` checks.
  const adapterFallback = adapter as AdapterWithFallback
  const isFallbackAdapter =
    'isFallbackAdapter' in info
      ? Boolean(info.isFallbackAdapter)
      : 'isFallbackAdapter' in adapter
        ? Boolean(adapterFallback.isFallbackAdapter)
        : false

  let intentionallyDisposed = false
  void device.lost.then((lostInfo) => {
    if (!intentionallyDisposed) onDeviceLost?.(lostInfo.message || lostInfo.reason || 'device lost')
  })

  const rawContext = canvas.getContext('webgpu')
  if (!(rawContext instanceof GPUCanvasContext)) throw new Error('Could not acquire webgpu canvas context')
  const context = rawContext
  const format = navigator.gpu.getPreferredCanvasFormat()
  context.configure({
    device,
    format,
    alphaMode: 'premultiplied',
    usage: GPU_TEXTURE_USAGE_RENDER_ATTACHMENT | GPU_TEXTURE_USAGE_COPY_SRC,
  })

  const vis = GPU_SHADER_STAGE_VERTEX | GPU_SHADER_STAGE_FRAGMENT
  const surfaceBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: vis, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: FRAME_UNIFORM_BYTES } },
      { binding: 1, visibility: vis, sampler: { type: 'filtering' } },
      { binding: 2, visibility: vis, texture: { sampleType: 'float', viewDimension: '2d' } },
    ],
  })
  const customBindGroupLayout = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: vis, buffer: { type: 'uniform', hasDynamicOffset: false } }],
  })
  const emptyBindGroupLayout = device.createBindGroupLayout({ entries: [] })
  const emptyBindGroup = device.createBindGroup({ layout: emptyBindGroupLayout, entries: [] })
  const backdropBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPU_SHADER_STAGE_FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 1, visibility: GPU_SHADER_STAGE_FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
    ],
  })
  const backdropSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
  const frameRing = createFrameRing(device)

  let backdropTex: GPUTexture | null = null
  let backdropW = 0
  let backdropH = 0
  let cachedBackdropBg: GPUBindGroup | null = null

  const ensureBackdrop = (w: number, h: number): GPUBindGroup => {
    const safeW = Math.max(1, w)
    const safeH = Math.max(1, h)
    if (!backdropTex || backdropW !== safeW || backdropH !== safeH || !cachedBackdropBg) {
      backdropTex?.destroy()
      backdropTex = device.createTexture({
        size: [safeW, safeH],
        format,
        usage: GPU_TEXTURE_USAGE_TEXTURE_BINDING | GPU_TEXTURE_USAGE_COPY_DST,
      })
      backdropW = safeW
      backdropH = safeH
      cachedBackdropBg = device.createBindGroup({
        layout: backdropBindGroupLayout,
        entries: [
          { binding: 0, resource: backdropSampler },
          { binding: 1, resource: backdropTex.createView() },
        ],
      })
    }
    return cachedBackdropBg
  }

  const mipLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPU_SHADER_STAGE_FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 1, visibility: GPU_SHADER_STAGE_FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
    ],
  })
  const mipModule = device.createShaderModule({ code: MIPMAP_PASS_WGSL })
  const mipPipeline = await device.createRenderPipelineAsync({
    layout: device.createPipelineLayout({ bindGroupLayouts: [mipLayout] }),
    vertex: { module: mipModule, entryPoint: 'vsMain' },
    fragment: { module: mipModule, entryPoint: 'fsMain', targets: [{ format: 'rgba8unorm' }] },
    primitive: { topology: 'triangle-list' },
  })
  const mipSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })

  let depthTex: GPUTexture | null = null
  let depthWidth = 0
  let depthHeight = 0

  const ensureDepth = (w: number, h: number): GPUTextureView => {
    const safeW = Math.max(1, w)
    const safeH = Math.max(1, h)
    if (!depthTex || depthWidth !== safeW || depthHeight !== safeH) {
      depthTex?.destroy()
      depthTex = device.createTexture({
        size: [safeW, safeH],
        format: 'depth24plus',
        usage: GPU_TEXTURE_USAGE_RENDER_ATTACHMENT,
      })
      depthWidth = safeW
      depthHeight = safeH
    }
    return depthTex.createView()
  }

  return {
    device,
    format,
    isFallbackAdapter,
    maxTextureDimension2D,
    surfaceBindGroupLayout,
    customBindGroupLayout,
    emptyBindGroupLayout,
    backdropBindGroupLayout,
    emptyBindGroup,
    get frameUniformBuffer() {
      return frameRing.buffer
    },
    validationErrors,
    resize(width, height) {
      const w = Math.max(1, Math.round(width))
      const h = Math.max(1, Math.round(height))
      if (canvas.width !== w) canvas.width = w
      if (canvas.height !== h) canvas.height = h
      ensureDepth(w, h)
    },
    generateMipmaps(texture, mipCount) {
      device.pushErrorScope('validation')
      const encoder = device.createCommandEncoder()
      for (let level = 1; level < mipCount; level++) {
        // Filtering in plain rgba8unorm preserves encoded premultiplied values (decisions.md #48).
        const src = texture.createView({ format: 'rgba8unorm', baseMipLevel: level - 1, mipLevelCount: 1 })
        const dst = texture.createView({ format: 'rgba8unorm', baseMipLevel: level, mipLevelCount: 1 })
        const bg = device.createBindGroup({
          layout: mipLayout,
          entries: [
            { binding: 0, resource: mipSampler },
            { binding: 1, resource: src },
          ],
        })
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view: dst, loadOp: 'clear', storeOp: 'store' }],
        })
        pass.setPipeline(mipPipeline)
        pass.setBindGroup(0, bg)
        pass.draw(3)
        pass.end()
      }
      device.queue.submit([encoder.finish()])
      void device.popErrorScope().then((err) => {
        if (err) recordWebGpuError(err.message, validationErrors)
      })
    },
    render(items) {
      device.pushErrorScope('validation')
      frameRing.ensureCapacity(items.length)
      const baseIndices: number[] = []
      const backdropIndices: number[] = []
      for (let i = 0; i < items.length; i++) {
        const item = items[i]!
        if (item.material.usesDynamicFrameOffset) {
          frameRing.write(i, item.mvp, item.modelWorld, item.size, item.radii)
        } else {
          item.material.updateFrameUniforms(item.mvp, item.modelWorld, item.size, item.radii)
        }
        if (item.material.needsBackdrop) backdropIndices.push(i)
        else baseIndices.push(i)
      }

      const colorTex = context.getCurrentTexture()
      const colorView = colorTex.createView()
      const depthView = ensureDepth(colorTex.width, colorTex.height)
      const encoder = device.createCommandEncoder()
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: colorView,
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
        depthStencilAttachment: {
          view: depthView,
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
        },
      })

      let draws = 0
      const receipts: { readonly item: MicroDrawItem; readonly triangles: number }[] = []
      for (const idx of baseIndices) {
        const item = items[idx]!
        const triangles = encodeDrawItem(pass, item, idx * frameRing.stride, null)
        if (triangles > 0) {
          draws++
          receipts.push({ item, triangles })
        }
      }
      pass.end()

      if (backdropIndices.length > 0) {
        const backdropBg = ensureBackdrop(colorTex.width, colorTex.height)
        if (backdropTex) {
          encoder.copyTextureToTexture({ texture: colorTex }, { texture: backdropTex }, [colorTex.width, colorTex.height])
        }
        const pass2 = encoder.beginRenderPass({
          colorAttachments: [{ view: colorView, loadOp: 'load', storeOp: 'store' }],
          depthStencilAttachment: {
            view: depthView,
            depthLoadOp: 'load',
            depthStoreOp: 'store',
          },
        })
        for (const idx of backdropIndices) {
          const item = items[idx]!
          const triangles = encodeDrawItem(pass2, item, idx * frameRing.stride, backdropBg)
          if (triangles > 0) {
            draws++
            receipts.push({ item, triangles })
          }
        }
        pass2.end()
      }

      device.queue.submit([encoder.finish()])
      void device.popErrorScope().then((err) => {
        if (err) recordWebGpuError(err.message, validationErrors)
      })

      for (const r of receipts) {
        r.item.onPassComplete?.({ colorWritten: r.item.colorWrite, triangles: r.triangles })
      }
      return draws
    },
    simulateDeviceLoss() {
      // Deliberate test fault: keeps intentionallyDisposed false so device.lost triggers onDeviceLost.
      device.destroy()
    },
    dispose() {
      intentionallyDisposed = true
      frameRing.dispose()
      depthTex?.destroy()
      depthTex = null
      backdropTex?.destroy()
      backdropTex = null
      cachedBackdropBg = null
      device.destroy()
    },
  }
}
