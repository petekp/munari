// Lazy multi-level 5-tap Kawase downsample backdrop blur — imported dynamically
// only when a `needsBackdrop: true` Surface compiles so opaque pages ship zero blur code.
//
// The law: the copy holds premultiplied linear light in an sRGB texture, so the
// GPU's own filtering averages light (`decisions.md #80`). The canvas holds
// premultiplied sRGB (`decisions.md #5`), so a pass converts it into the first
// level: a texture view alone would decode the color with its alpha still in it.
// While the copy held sRGB, every read between two texels averaged encoded
// values, and text behind Frosted glass came out too dark and too wide
// (2026-12-27, roughness 0.5: 9.2 of 255 levels from a picture of 1,024 taps, and
// 5.7 with light in the copy). Each further level reads the one above through 5
// taps clamped to the copied crop. Level views and bind groups rebuild only on
// resize.
//
// Ownership: `@petepetrash/munari/gpu`.

import { projectedCover, type ClipCorner } from '@munari/core'
import { SURFACE_WGSL_COMMON } from './gpuGeometry'
import { retireGpuResource } from './gpuRetire'
import { computeBackdropCacheKey, type DepthSliceInfo } from './backdropCacheKey'
import type { Box } from '../primitives/surface/canvasScroll'
import type { GpuDrawItem } from './gpuDrawTypes'
import type { BindDraw } from './webgpuDraws'
import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_UNIFORM, GPU_SHADER_STAGE_FRAGMENT, GPU_TEXTURE_USAGE_RENDER_ATTACHMENT, GPU_TEXTURE_USAGE_TEXTURE_BINDING } from './gpuConstants'

// Covers mip LODs 0..5 (up to ~32 CSS px radius at DPR 2) matching finishTransmissive clamp(lod, 0, 4.5).
const MAX_BACKDROP_MIPS = 6

const BACKDROP_BLUR_WGSL =
  SURFACE_WGSL_COMMON +
  /* wgsl */ `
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
@group(0) @binding(2) var<uniform> cropUv: vec4f;

@fragment
fn fsCopy(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let pm = textureLoad(tex, vec2i(pos.xy), 0);
  let straight = select(vec3f(0.0), pm.rgb / max(pm.a, 1e-4), pm.a > 0.002);
  return vec4f(srgbEotf(straight) * pm.a, pm.a);
}

fn sampleCrop(uv: vec2f) -> vec4f {
  return textureSampleLevel(tex, samp, clamp(uv, cropUv.xy, cropUv.zw), 0.0);
}

@fragment
fn fsMain(@location(0) uv: vec2f) -> @location(0) vec4f {
  let stepUv = vec2f(1.0) / max(vec2f(textureDimensions(tex)), vec2f(1.0));
  let c = sampleCrop(uv) * 0.5;
  let nw = sampleCrop(uv + vec2f(-stepUv.x, -stepUv.y)) * 0.125;
  let ne = sampleCrop(uv + vec2f(stepUv.x, -stepUv.y)) * 0.125;
  let sw = sampleCrop(uv + vec2f(-stepUv.x, stepUv.y)) * 0.125;
  let se = sampleCrop(uv + vec2f(stepUv.x, stepUv.y)) * 0.125;
  return c + nw + ne + sw + se;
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

/** Returns the intersection of two pixel rectangles, or `null` if disjoint. */
export function intersectCropRect(a: CropRect, b: CropRect): CropRect | null {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.w, b.x + b.w)
  const bottom = Math.min(a.y + a.h, b.y + b.h)
  if (right <= x || bottom <= y) return null
  return { x, y, w: right - x, h: bottom - y }
}

/** True when `outer` completely covers `inner`. */
export function cropContains(outer: CropRect, inner: CropRect): boolean {
  return (
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.w >= inner.x + inner.w &&
    outer.y + outer.h >= inner.y + inner.h
  )
}

function bandToPixelRect(band: Box, width: number, height: number, viewportW: number): CropRect {
  const scale = width / Math.max(1, viewportW)
  const x = Math.floor(band.left * scale)
  const y = Math.floor(band.top * scale)
  const right = Math.min(width, Math.ceil(band.right * scale))
  const bottom = Math.min(height, Math.ceil(band.bottom * scale))
  return { x, y, w: right - x, h: bottom - y }
}

function paddedBandOrFull(band: Box | null, width: number, height: number, viewportW: number, pad: number): CropRect {
  if (band === null) return { x: 0, y: 0, w: width, h: height }
  const b = bandToPixelRect(band, width, height, viewportW)
  return clampBackdropCrop({ x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 }, width, height)
}

function projectItemCover(item: GpuDrawItem, width: number, height: number) {
  const m = item.mvp
  const { minX: bx0, minY: by0, minZ: bz0, maxX: bx1, maxY: by1, maxZ: bz1 } = item.geometry.bounds
  const corners: ClipCorner[] = []
  // Bit order: bit 0 = X, bit 1 = Y, bit 2 = Z, matching `projectedCover`'s `i ^ bit` edge adjacency.
  for (let cz = 0; cz < 2; cz++) {
    const pz = cz === 0 ? bz0 : bz1
    for (let cy = 0; cy < 2; cy++) {
      const py = cy === 0 ? by0 : by1
      for (let cx = 0; cx < 2; cx++) {
        const px = cx === 0 ? bx0 : bx1
        corners.push([
          m[0]! * px + m[4]! * py + m[8]! * pz + m[12]!,
          m[1]! * px + m[5]! * py + m[9]! * pz + m[13]!,
          m[3]! * px + m[7]! * py + m[11]! * pz + m[15]!,
        ])
      }
    }
  }
  return projectedCover(corners, width, height)
}

/**
 * Projects all `needsBackdrop` item AABBs (clipping camera-plane crossings via `projectedCover`)
 * to padded canvas pixels for cropped blur copies. Returns `null` when a scroll `band` excludes
 * every glass item completely. Falls back conservatively for shader-displaced geometry.
 */
function computeBackdropCropRect(
  items: readonly GpuDrawItem[],
  backdropIndices: readonly number[],
  width: number,
  height: number,
  dpr: number,
  band: Box | null,
  viewportW: number,
): CropRect | null {
  const pad = Math.max(64, Math.ceil(48 * dpr))
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const idx of backdropIndices) {
    const item = items[idx]!
    if (item.geometry.deformed || item.material.deformsVertices === true) {
      return paddedBandOrFull(band, width, height, viewportW, pad)
    }
    const cover = projectItemCover(item, width, height)
    if (!cover) continue
    if (cover.left < minX) minX = cover.left
    if (cover.top < minY) minY = cover.top
    if (cover.right > maxX) maxX = cover.right
    if (cover.bottom > maxY) maxY = cover.bottom
  }
  if (minX > maxX || minY > maxY) return paddedBandOrFull(band, width, height, viewportW, pad)
  let visible: CropRect = { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
  if (band !== null) {
    const hit = intersectCropRect(visible, bandToPixelRect(band, width, height, viewportW))
    if (!hit) return null
    visible = hit
  }
  return clampBackdropCrop(
    { x: visible.x - pad, y: visible.y - pad, w: visible.w + pad * 2, h: visible.h + pad * 2 },
    width,
    height,
  )
}

interface BlurLevel {
  readonly dstView: GPUTextureView
  /** Reads the level above. */
  readonly bg: GPUBindGroup
}

export interface BackdropBlurEngine {
  /** `source`: what the canvas drew, premultiplied sRGB, readable by a shader. */
  encode(
    encoder: GPUCommandEncoder,
    source: GPUTexture,
    width: number,
    height: number,
    items: readonly GpuDrawItem[],
    baseIndices: readonly number[],
    backdropIndices: readonly number[],
    dpr: number,
    isSolid: boolean,
    band: Box | null,
    viewportW: number,
    bind: BindDraw,
    slices: DepthSliceInfo,
  ): GPUBindGroup
  /** Commits or rolls back the last `encode` cache update based on whether `queue.submit` succeeded. */
  settle(submitted: boolean): void
  dispose(): void
}

/** Builds the lazy multi-mip backdrop downsample pipelines for a canvas of `format`. */
export async function createBackdropBlur(
  device: GPUDevice,
  format: GPUTextureFormat,
  backdropBindGroupLayout: GPUBindGroupLayout,
  backdropSampler: GPUSampler,
): Promise<BackdropBlurEngine> {
  const levelLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPU_SHADER_STAGE_FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 1, visibility: GPU_SHADER_STAGE_FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
      { binding: 2, visibility: GPU_SHADER_STAGE_FRAGMENT, buffer: { type: 'uniform' } },
    ],
  })
  const module = device.createShaderModule({ label: 'munari-backdrop-blur', code: BACKDROP_BLUR_WGSL })
  const copyFormat: GPUTextureFormat = format === 'rgba8unorm' ? 'rgba8unorm-srgb' : 'bgra8unorm-srgb'
  const layout = device.createPipelineLayout({ bindGroupLayouts: [levelLayout] })
  const createPass = (entryPoint: 'fsCopy' | 'fsMain') =>
    device.createRenderPipelineAsync({
      label: `munari-backdrop-blur-${entryPoint}`,
      layout,
      vertex: { module, entryPoint: 'vsMain' },
      fragment: { module, entryPoint, targets: [{ format: copyFormat }] },
      primitive: { topology: 'triangle-list' },
    })
  const [copyPipeline, downPipeline] = await Promise.all([createPass('fsCopy'), createPass('fsMain')])
  const levelSampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  })
  const cropUvBuf = device.createBuffer({
    size: 16,
    usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST,
  })
  const cropUvScratch = new Float32Array(4)
  const prevCropUv = new Float32Array(4)
  let hasCropUv = false
  const sourceCache = new WeakMap<GPUTexture, GPUBindGroup>()
  const readFrom = (view: GPUTextureView) =>
    device.createBindGroup({
      layout: levelLayout,
      entries: [
        { binding: 0, resource: levelSampler },
        { binding: 1, resource: view },
        { binding: 2, resource: { buffer: cropUvBuf } },
      ],
    })

  let tex: GPUTexture | null = null
  let curW = 0
  let curH = 0
  let copyView: GPUTextureView | null = null
  let levels: BlurLevel[] = []
  let fullBg: GPUBindGroup | null = null
  let lastCacheKey: string | null = null
  let lastCachedRegion: CropRect | null = null
  let pendingUpdate: { kind: 'none' } | { kind: 'hit' } | { kind: 'miss'; key: string | null; region: CropRect | null } = { kind: 'none' }

  const clearCache = () => {
    lastCacheKey = null
    lastCachedRegion = null
    pendingUpdate = { kind: 'none' }
  }

  const ensureResources = (w: number, h: number) => {
    const safeW = Math.max(1, w)
    const safeH = Math.max(1, h)
    if (tex && curW === safeW && curH === safeH && fullBg) return
    clearCache()
    retireGpuResource(device, tex)
    const mipCount = Math.min(MAX_BACKDROP_MIPS, Math.max(1, Math.floor(Math.log2(Math.max(safeW, safeH))) + 1))
    tex = device.createTexture({
      size: [safeW, safeH],
      mipLevelCount: mipCount,
      format: copyFormat,
      usage: GPU_TEXTURE_USAGE_TEXTURE_BINDING | GPU_TEXTURE_USAGE_RENDER_ATTACHMENT,
    })
    curW = safeW
    curH = safeH
    copyView = tex.createView({ baseMipLevel: 0, mipLevelCount: 1 })
    levels = []
    let above = copyView
    for (let level = 1; level < mipCount; level++) {
      const dstView = tex.createView({ baseMipLevel: level, mipLevelCount: 1 })
      levels.push({ dstView, bg: readFrom(above) })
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

  return {
    encode(encoder, source, width, height, items, baseIndices, backdropIndices, dpr, isSolid, band, viewportW, bind, slices) {
      ensureResources(width, height)
      if (!copyView || !fullBg) throw new Error('Backdrop blur allocation failed')
      const region = computeBackdropCropRect(items, backdropIndices, curW, curH, dpr, band, viewportW)
      if (region === null) {
        pendingUpdate = { kind: 'hit' }
        return fullBg
      }
      const cacheKey = computeBackdropCacheKey({ width: curW, height: curH, dpr, isSolid, band, items, baseIndices, bind, slices })
      if (cacheKey !== null && cacheKey === lastCacheKey && lastCachedRegion !== null && cropContains(lastCachedRegion, region)) {
        pendingUpdate = { kind: 'hit' }
        return fullBg
      }
      const minU = Math.min(1, (region.x + 0.5) / curW)
      const minV = Math.min(1, (region.y + 0.5) / curH)
      cropUvScratch[0] = minU
      cropUvScratch[1] = minV
      cropUvScratch[2] = Math.max(minU, (region.x + region.w - 0.5) / curW)
      cropUvScratch[3] = Math.max(minV, (region.y + region.h - 0.5) / curH)
      if (
        !hasCropUv ||
        cropUvScratch[0] !== prevCropUv[0] ||
        cropUvScratch[1] !== prevCropUv[1] ||
        cropUvScratch[2] !== prevCropUv[2] ||
        cropUvScratch[3] !== prevCropUv[3]
      ) {
        hasCropUv = true
        prevCropUv.set(cropUvScratch)
        device.queue.writeBuffer(cropUvBuf, 0, cropUvScratch)
      }

      const drawInto = (view: GPUTextureView, pipeline: GPURenderPipeline, bg: GPUBindGroup, scissor: CropRect) => {
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] })
        pass.setPipeline(pipeline)
        pass.setScissorRect(scissor.x, scissor.y, scissor.w, scissor.h)
        pass.setBindGroup(0, bg)
        pass.draw(3)
        pass.end()
      }
      let sourceBg = sourceCache.get(source)
      if (!sourceBg) {
        sourceBg = readFrom(source.createView())
        sourceCache.set(source, sourceBg)
      }
      drawInto(copyView, copyPipeline, sourceBg, region)
      levels.forEach(({ dstView, bg }, index) => {
        const level = index + 1
        const mipW = Math.max(1, curW >> level)
        const mipH = Math.max(1, curH >> level)
        const scale = 1 << level
        const sx = Math.max(0, Math.floor(region.x / scale) - 1)
        const sy = Math.max(0, Math.floor(region.y / scale) - 1)
        const sw = Math.max(1, Math.min(mipW - sx, Math.ceil((region.x + region.w) / scale) + 1 - sx))
        const sh = Math.max(1, Math.min(mipH - sy, Math.ceil((region.y + region.h) / scale) + 1 - sy))
        drawInto(dstView, downPipeline, bg, { x: sx, y: sy, w: sw, h: sh })
      })
      pendingUpdate = { kind: 'miss', key: cacheKey, region }
      return fullBg
    },
    settle(submitted) {
      if (pendingUpdate.kind === 'miss') {
        if (submitted) {
          lastCacheKey = pendingUpdate.key
          lastCachedRegion = pendingUpdate.region
        } else {
          lastCacheKey = null
          lastCachedRegion = null
        }
      }
      pendingUpdate = { kind: 'none' }
    },
    dispose() {
      clearCache()
      retireGpuResource(device, tex)
      retireGpuResource(device, cropUvBuf)
      hasCropUv = false
      tex = null
      copyView = null
      levels = []
      fullBg = null
    },
  }
}
