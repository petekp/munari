// Lazy single-compute-pass 5-tap Kawase downsample backdrop blur — imported
// dynamically only when a `needsBackdrop: true` Surface compiles so opaque
// pages ship zero blur code.
//
// The law: the copy holds premultiplied linear light in an `rgba16float`
// texture (`decisions.md #80`), so the GPU's own filtering averages light with
// 10-bit half-float precision and zero `srgbOetf` re-encoding between mips.
// The canvas holds premultiplied sRGB (`decisions.md #5`), so mip 0 decodes
// straight RGB into linear light before premultiplying back. All mips 0..5 run
// inside one compute pass with per-level dynamic uniform crop rects, avoiding
// render-pass tile clear/store overhead on Apple TBDR (M5 Pro Chrome 159:
// full 2880×1800 0.433 → 0.165 ms span / 1.999 → 0.163 ms pass sum;
// 960×640 crop 0.088 → 0.037 ms span / 0.416 → 0.036 ms pass sum). Because
// every crop blur costs ~35 µs, no CPU backdrop cache key or content-version
// tracking is needed.
//
// Ownership: `@petepetrash/munari/gpu`.

import type { Box } from '../primitives/surface/canvasScroll'
import {
  GPU_BUFFER_USAGE_COPY_DST,
  GPU_BUFFER_USAGE_UNIFORM,
  GPU_SHADER_STAGE_COMPUTE,
  GPU_TEXTURE_USAGE_STORAGE_BINDING,
  GPU_TEXTURE_USAGE_TEXTURE_BINDING,
} from './gpuConstants'
import { retireGpuResource } from './gpuRetire'

// Covers mip LODs 0..5 (up to ~32 CSS px radius at DPR 2) matching finishTransmissive clamp(lod, 0, 4.5).
const MAX_BACKDROP_MIPS = 6
const CROP_SLOT_FLOATS = 8

const BACKDROP_BLUR_WGSL = /* wgsl */ `
struct CropParams {
  uv: vec4f,
  rect: vec4u,
};

fn srgbEotf(c: vec3f) -> vec3f {
  let lo = c / 12.92;
  let hi = pow((max(c, vec3f(0.0)) + 0.055) / 1.055, vec3f(2.4));
  return select(hi, lo, c <= vec3f(0.04045));
}

@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var dst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var<uniform> crop: CropParams;
@group(0) @binding(3) var samp: sampler;

@compute @workgroup_size(8, 8, 1)
fn csCopy(@builtin(global_invocation_id) gid: vec3u) {
  let dim = textureDimensions(dst);
  let coord = crop.rect.xy + gid.xy;
  if (gid.x >= crop.rect.z || gid.y >= crop.rect.w || coord.x >= dim.x || coord.y >= dim.y) { return; }
  let pm = textureLoad(src, vec2i(coord), 0);
  let straight = select(vec3f(0.0), pm.rgb / max(pm.a, 1e-4), pm.a > 0.002);
  textureStore(dst, vec2i(coord), vec4f(srgbEotf(straight) * pm.a, pm.a));
}

fn sampleCrop(uv: vec2f) -> vec4f {
  return textureSampleLevel(src, samp, clamp(uv, crop.uv.xy, crop.uv.zw), 0.0);
}

@compute @workgroup_size(8, 8, 1)
fn csDown(@builtin(global_invocation_id) gid: vec3u) {
  let dstDim = textureDimensions(dst);
  let coord = crop.rect.xy + gid.xy;
  if (gid.x >= crop.rect.z || gid.y >= crop.rect.w || coord.x >= dstDim.x || coord.y >= dstDim.y) { return; }
  let uv = (vec2f(coord) + 0.5) / vec2f(dstDim);
  let stepUv = vec2f(1.0) / max(vec2f(textureDimensions(src)), vec2f(1.0));
  let c = sampleCrop(uv) * 0.5;
  let nw = sampleCrop(uv + vec2f(-stepUv.x, -stepUv.y)) * 0.125;
  let ne = sampleCrop(uv + vec2f(stepUv.x, -stepUv.y)) * 0.125;
  let sw = sampleCrop(uv + vec2f(-stepUv.x, stepUv.y)) * 0.125;
  let se = sampleCrop(uv + vec2f(stepUv.x, stepUv.y)) * 0.125;
  textureStore(dst, vec2i(coord), c + nw + ne + sw + se);
}
`

export interface CropRect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** Clamps a pixel-space crop rectangle to `[0, width] x [0, height]` covering the full float span. */
export function clampBackdropCrop(crop: CropRect, width: number, height: number): CropRect {
  const safeW = Math.max(1, width)
  const safeH = Math.max(1, height)
  const x = Math.max(0, Math.min(safeW - 1, Math.floor(crop.x)))
  const y = Math.max(0, Math.min(safeH - 1, Math.floor(crop.y)))
  const right = Math.ceil(crop.x + crop.w)
  const bottom = Math.ceil(crop.y + crop.h)
  const w = Math.max(1, Math.min(safeW - x, right - x))
  const h = Math.max(1, Math.min(safeH - y, bottom - y))
  return { x, y, w, h }
}

function bandToPixelRect(band: Box, width: number, height: number, viewportW: number): CropRect {
  const scale = width / Math.max(1, viewportW)
  const x = Math.floor(band.left * scale)
  const y = Math.floor(band.top * scale)
  const right = Math.min(width, Math.ceil(band.right * scale))
  const bottom = Math.min(height, Math.ceil(band.bottom * scale))
  return { x, y, w: right - x, h: bottom - y }
}

/**
 * Full canvas when no scroll band limits the frame, or the padded scroll band
 * otherwise. Compute writes only this region (unlike render passes that clear
 * the whole target), so never crop tighter than the full region any arbitrary
 * `needsBackdrop` material (e.g. refraction shifts) may sample.
 */
function paddedBandOrFull(band: Box | null, width: number, height: number, viewportW: number, dpr: number): CropRect {
  if (band === null) return { x: 0, y: 0, w: width, h: height }
  const pad = Math.max(64, Math.ceil(48 * dpr))
  const b = bandToPixelRect(band, width, height, viewportW)
  return clampBackdropCrop({ x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 }, width, height)
}

export interface BackdropBlurEngine {
  /** `source`: what the canvas drew, premultiplied sRGB, readable by a shader. */
  encode(
    encoder: GPUCommandEncoder,
    source: GPUTexture,
    width: number,
    height: number,
    dpr: number,
    band: Box | null,
    viewportW: number,
  ): GPUBindGroup
  dispose(): void
}

/** Builds the lazy single-compute-pass multi-mip `rgba16float` backdrop downsample engine. */
export async function createBackdropBlur(
  device: GPUDevice,
  backdropBindGroupLayout: GPUBindGroupLayout,
  backdropSampler: GPUSampler,
): Promise<BackdropBlurEngine> {
  const sharedEntries: GPUBindGroupLayoutEntry[] = [
    { binding: 0, visibility: GPU_SHADER_STAGE_COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
    { binding: 1, visibility: GPU_SHADER_STAGE_COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
    { binding: 2, visibility: GPU_SHADER_STAGE_COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
  ]
  const copyLayout = device.createBindGroupLayout({ entries: sharedEntries })
  const downLayout = device.createBindGroupLayout({
    entries: [
      ...sharedEntries,
      { binding: 3, visibility: GPU_SHADER_STAGE_COMPUTE, sampler: { type: 'filtering' } },
    ],
  })
  const module = device.createShaderModule({ label: 'munari-backdrop-blur', code: BACKDROP_BLUR_WGSL })
  const [copyPipeline, downPipeline] = await Promise.all([
    device.createComputePipelineAsync({
      label: 'munari-backdrop-blur-copy',
      layout: device.createPipelineLayout({ bindGroupLayouts: [copyLayout] }),
      compute: { module, entryPoint: 'csCopy' },
    }),
    device.createComputePipelineAsync({
      label: 'munari-backdrop-blur-down',
      layout: device.createPipelineLayout({ bindGroupLayouts: [downLayout] }),
      compute: { module, entryPoint: 'csDown' },
    }),
  ])
  const levelSampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  })
  const stride = Math.max(256, device.limits?.minUniformBufferOffsetAlignment ?? 256)
  const strideWords = stride / 4
  const cropBuf = device.createBuffer({
    size: MAX_BACKDROP_MIPS * stride,
    usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST,
  })
  const cropData = new ArrayBuffer(MAX_BACKDROP_MIPS * stride)
  const cropF32 = new Float32Array(cropData)
  const cropU32 = new Uint32Array(cropData)
  const prevRegion = { x: -1, y: -1, w: -1, h: -1 }
  let sourceCache = new WeakMap<GPUTexture, GPUBindGroup>()

  let tex: GPUTexture | null = null
  let curW = 0
  let curH = 0
  let mipCount = 0
  let copyDstView: GPUTextureView | null = null
  let levelBgs: GPUBindGroup[] = []
  let fullBg: GPUBindGroup | null = null

  const ensureResources = (w: number, h: number) => {
    const safeW = Math.max(1, w)
    const safeH = Math.max(1, h)
    if (tex && curW === safeW && curH === safeH && fullBg) return
    retireGpuResource(device, tex)
    // Source bind groups also capture `copyDstView`, so a new destination texture invalidates them all.
    sourceCache = new WeakMap()
    mipCount = Math.min(MAX_BACKDROP_MIPS, Math.max(1, Math.floor(Math.log2(Math.max(safeW, safeH))) + 1))
    tex = device.createTexture({
      size: [safeW, safeH],
      mipLevelCount: mipCount,
      format: 'rgba16float',
      usage: GPU_TEXTURE_USAGE_TEXTURE_BINDING | GPU_TEXTURE_USAGE_STORAGE_BINDING,
    })
    curW = safeW
    curH = safeH
    prevRegion.w = -1
    copyDstView = tex.createView({ baseMipLevel: 0, mipLevelCount: 1 })
    levelBgs = []
    let above = copyDstView
    for (let level = 1; level < mipCount; level++) {
      const dstView = tex.createView({ baseMipLevel: level, mipLevelCount: 1 })
      levelBgs.push(device.createBindGroup({
        layout: downLayout,
        entries: [
          { binding: 0, resource: above },
          { binding: 1, resource: dstView },
          { binding: 2, resource: { buffer: cropBuf, size: CROP_SLOT_FLOATS * 4 } },
          { binding: 3, resource: levelSampler },
        ],
      }))
      above = dstView
    }
    fullBg = device.createBindGroup({
      layout: backdropBindGroupLayout,
      entries: [
        { binding: 0, resource: backdropSampler },
        { binding: 1, resource: tex.createView() },
      ],
    })
  }

  const writeCropSlots = (region: CropRect) => {
    if (prevRegion.x === region.x && prevRegion.y === region.y && prevRegion.w === region.w && prevRegion.h === region.h) return
    prevRegion.x = region.x
    prevRegion.y = region.y
    prevRegion.w = region.w
    prevRegion.h = region.h
    const minU = Math.min(1, (region.x + 0.5) / curW)
    const minV = Math.min(1, (region.y + 0.5) / curH)
    const maxU = Math.max(minU, (region.x + region.w - 0.5) / curW)
    const maxV = Math.max(minV, (region.y + region.h - 0.5) / curH)
    cropF32[0] = minU
    cropF32[1] = minV
    cropF32[2] = maxU
    cropF32[3] = maxV
    cropU32[4] = region.x
    cropU32[5] = region.y
    cropU32[6] = region.w
    cropU32[7] = region.h
    for (let level = 1; level < mipCount; level++) {
      const base = level * strideWords
      const mipW = Math.max(1, curW >> level)
      const mipH = Math.max(1, curH >> level)
      const scale = 1 << level
      const sx = Math.max(0, Math.floor(region.x / scale) - 1)
      const sy = Math.max(0, Math.floor(region.y / scale) - 1)
      const sw = Math.max(1, Math.min(mipW - sx, Math.ceil((region.x + region.w) / scale) + 1 - sx))
      const sh = Math.max(1, Math.min(mipH - sy, Math.ceil((region.y + region.h) / scale) + 1 - sy))
      cropF32[base] = minU
      cropF32[base + 1] = minV
      cropF32[base + 2] = maxU
      cropF32[base + 3] = maxV
      cropU32[base + 4] = sx
      cropU32[base + 5] = sy
      cropU32[base + 6] = sw
      cropU32[base + 7] = sh
    }
    device.queue.writeBuffer(cropBuf, 0, cropData, 0, mipCount * stride)
  }

  return {
    encode(encoder, source, width, height, dpr, band, viewportW) {
      ensureResources(width, height)
      if (!copyDstView || !fullBg) throw new Error('Backdrop blur allocation failed')
      const region = paddedBandOrFull(band, curW, curH, viewportW, dpr)
      writeCropSlots(region)

      let sourceBg = sourceCache.get(source)
      if (!sourceBg) {
        sourceBg = device.createBindGroup({
          layout: copyLayout,
          entries: [
            { binding: 0, resource: source.createView() },
            { binding: 1, resource: copyDstView },
            { binding: 2, resource: { buffer: cropBuf, size: CROP_SLOT_FLOATS * 4 } },
          ],
        })
        sourceCache.set(source, sourceBg)
      }
      const pass = encoder.beginComputePass({ label: 'munari-backdrop-blur' })
      pass.setPipeline(copyPipeline)
      pass.setBindGroup(0, sourceBg, [0])
      pass.dispatchWorkgroups(Math.ceil(region.w / 8), Math.ceil(region.h / 8))
      pass.setPipeline(downPipeline)
      for (let i = 0; i < levelBgs.length; i++) {
        const bg = levelBgs[i]
        if (!bg) continue
        const base = (i + 1) * strideWords
        const sw = cropU32[base + 6] ?? 1
        const sh = cropU32[base + 7] ?? 1
        pass.setBindGroup(0, bg, [(i + 1) * stride])
        pass.dispatchWorkgroups(Math.ceil(sw / 8), Math.ceil(sh / 8))
      }
      pass.end()
      return fullBg
    },
    dispose() {
      retireGpuResource(device, tex)
      retireGpuResource(device, cropBuf)
      sourceCache = new WeakMap()
      prevRegion.w = -1
      tex = null
      copyDstView = null
      levelBgs = []
      fullBg = null
    },
  }
}
