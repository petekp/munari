// Dynamic texture slot setup for `@petepetrash/munari/gpu` — owns the
// `DynamicTextureSlot` types, the per-device fallback textures, the `@group(1)`
// layouts and samplers, and the checks that a fallback material matches its primary.
//
// The law: an ordinary 2D `GPUTextureView` cannot satisfy an `externalTexture`
// layout binding, so layout and pipeline keys carry the WGSL binding type
// (`decisions.md #85`). The per-draw import lives in `slotBinding.ts`.
//
// The lazily loaded video modules and `slotBinding.ts` import only types from this
// module. A runtime import from `videoDrawCoordinator.ts` moved `gpuGeometry` and the
// preload helper out of the page's entry chunk, and a page with a 2D slot loaded
// 521 B more gzip (Vite 8.2.0, 2026-12-01, `npm run gate:payload`, `decisions.md #85`).
//
// Ownership: `@petepetrash/munari/gpu`. `dynamicTextures.ts` is its only runtime consumer.

import type { GpuRenderer } from './gpuGeometry'
import type { GpuMaterial } from './gpuDrawTypes'
import type { ExtraAttribute } from './surfacePlane'
import type { SurfaceTexture } from './surfaceTextureHandle'
import { retireGpuResource } from './gpuRetire'
import {
  createManifestDriver,
  getManifestDriverMeta,
  manifestDriverMeta,
  type ManifestDriver,
  type ManifestDriverMeta,
  type MaterialManifest,
} from './manifest'
import { isExternalTextureSlot } from './slotBinding'
import { GPU_SHADER_STAGE_FRAGMENT, GPU_SHADER_STAGE_VERTEX, GPU_TEXTURE_USAGE_COPY_DST, GPU_TEXTURE_USAGE_TEXTURE_BINDING } from './gpuConstants'

export type ExternalVideoSource = HTMLVideoElement | VideoFrame

export interface DynamicTexture2DSlot {
  readonly kind?: 'texture-2d'
  readonly textureBinding: number
  readonly samplerBinding?: number
  readonly filter?: 'linear' | 'nearest'
  readonly mipmapFilter?: 'linear' | 'nearest'
  readonly addressMode?: 'clamp-to-edge' | 'repeat' | 'mirror-repeat'
  readonly getView: (renderer: GpuRenderer) => GPUTextureView | null
}

/** Binds a video as WGSL `texture_external`; each read converts from the decoder's format. */
export interface DynamicExternalTextureSlot {
  readonly kind: 'external-texture'
  readonly textureBinding: number
  readonly samplerBinding?: number
  readonly filter?: 'linear' | 'nearest'
  readonly colorSpace?: PredefinedColorSpace
  readonly getSource: (renderer: GpuRenderer) => ExternalVideoSource | null
}

/**
 * Binds a video as WGSL `texture_2d<f32>`: an `rgba8unorm` copy, made once per
 * new video frame, with the colors and orientation of `external-texture`.
 */
export interface DynamicVideoCopySlot {
  readonly kind: 'video-copy'
  readonly textureBinding: number
  readonly samplerBinding?: number
  readonly filter?: 'linear' | 'nearest'
  readonly colorSpace?: PredefinedColorSpace
  readonly getSource: (renderer: GpuRenderer) => ExternalVideoSource | null
}

export type DynamicVideoSlot = DynamicExternalTextureSlot | DynamicVideoCopySlot

/** A texture slot after setup, where a `surface-texture` slot has become a `texture-2d` slot. */
export type DynamicBoundSlot = DynamicTexture2DSlot | DynamicVideoSlot

/**
 * Binds another Surface's capture, from its `textureRef`, as WGSL
 * `texture_2d<f32>`. The capture can be larger than the Surface's box, so
 * `boxUniform` names a 4-float custom uniform that receives
 * `SurfaceTexture.boxRect()`. The driver writes that field: leave it out of
 * `writeUniforms`. It keeps its initial value until the first upload.
 */
export interface DynamicSurfaceTextureSlot<TBoxField extends string = string> {
  readonly kind: 'surface-texture'
  readonly textureBinding: number
  readonly samplerBinding?: number
  readonly filter?: 'linear' | 'nearest'
  readonly mipmapFilter?: 'linear' | 'nearest'
  readonly addressMode?: 'clamp-to-edge' | 'repeat' | 'mirror-repeat'
  readonly texture: { readonly current: SurfaceTexture | null }
  readonly boxUniform?: TBoxField
}

export type DynamicTextureSlot<TBoxField extends string = string> = DynamicBoundSlot | DynamicSurfaceTextureSlot<TBoxField>

export type DynamicManifestFallback<TValues> =
  | ManifestDriver<TValues>
  | ManifestDriver<Record<string, never>>
  | MaterialManifest<TValues>
  | MaterialManifest<Record<string, never>>

export interface CreateDynamicManifestDriverOptions<TValues> {
  readonly fallback?: DynamicManifestFallback<TValues>
}

export function isVideoSlot(slot: DynamicBoundSlot): slot is DynamicVideoSlot {
  return slot.kind === 'external-texture' || slot.kind === 'video-copy'
}

// Keyed by WGSL binding type, not slot kind: a `video-copy` slot binds the same
// `texture_2d<f32>` as a 2D slot, so the two share layouts and pipelines.
export function slotSignature(slot: DynamicBoundSlot): string {
  return `${isExternalTextureSlot(slot) ? 'ext' : '2d'}:${slot.textureBinding}:${slot.samplerBinding ?? ''}`
}

export interface DeviceDynamicCache {
  readonly layouts: Map<string, GPUBindGroupLayout>
  readonly samplers: Map<string, GPUSampler>
  readonly fallbackTex: GPUTexture
  readonly fallbackView: GPUTextureView
  readonly transparentTex: GPUTexture
  readonly transparentView: GPUTextureView
  fallbackVideoFrame: VideoFrame | null | undefined
}

const deviceDynamicCaches = new WeakMap<GPUDevice, DeviceDynamicCache>()

export function getDynamicCache(renderer: GpuRenderer): DeviceDynamicCache {
  let cache = deviceDynamicCaches.get(renderer.device)
  if (!cache) {
    const fallbackTex = renderer.device.createTexture({
      size: [1, 1],
      format: 'rgba8unorm',
      usage: GPU_TEXTURE_USAGE_TEXTURE_BINDING | GPU_TEXTURE_USAGE_COPY_DST,
    })
    renderer.device.queue.writeTexture(
      { texture: fallbackTex },
      new Uint8Array([18, 20, 24, 255]),
      { bytesPerRow: 4, rowsPerImage: 1 },
      [1, 1],
    )
    // A new texture's contents are zero, which is transparent black.
    const transparentTex = renderer.device.createTexture({
      size: [1, 1],
      format: 'rgba8unorm',
      usage: GPU_TEXTURE_USAGE_TEXTURE_BINDING,
    })
    cache = {
      layouts: new Map(),
      samplers: new Map(),
      fallbackTex,
      fallbackView: fallbackTex.createView(),
      transparentTex,
      transparentView: transparentTex.createView(),
      fallbackVideoFrame: undefined,
    }
    const target = cache
    renderer.onDispose(() => {
      retireGpuResource(renderer.device, target.fallbackTex)
      retireGpuResource(renderer.device, target.transparentTex)
      target.fallbackVideoFrame?.close()
      target.fallbackVideoFrame = null
      target.layouts.clear()
      target.samplers.clear()
      deviceDynamicCaches.delete(renderer.device)
    })
    deviceDynamicCaches.set(renderer.device, cache)
  }
  return cache
}

export function getOrCreateGroup1Layout(
  renderer: GpuRenderer,
  cache: DeviceDynamicCache,
  hasUniforms: boolean,
  slots: readonly DynamicBoundSlot[],
): GPUBindGroupLayout {
  const key = `${hasUniforms}|${slots.map(slotSignature).join(',')}`
  let layout = cache.layouts.get(key)
  if (!layout) {
    const entries: GPUBindGroupLayoutEntry[] = []
    if (hasUniforms) {
      entries.push({ binding: 0, visibility: GPU_SHADER_STAGE_VERTEX | GPU_SHADER_STAGE_FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: false } })
    }
    for (const s of slots) {
      if (s.samplerBinding !== undefined) {
        entries.push({ binding: s.samplerBinding, visibility: GPU_SHADER_STAGE_VERTEX | GPU_SHADER_STAGE_FRAGMENT, sampler: { type: 'filtering' } })
      }
      if (isExternalTextureSlot(s)) {
        entries.push({ binding: s.textureBinding, visibility: GPU_SHADER_STAGE_VERTEX | GPU_SHADER_STAGE_FRAGMENT, externalTexture: {} })
      } else {
        entries.push({
          binding: s.textureBinding,
          visibility: GPU_SHADER_STAGE_VERTEX | GPU_SHADER_STAGE_FRAGMENT,
          texture: { sampleType: 'float', viewDimension: '2d' },
        })
      }
    }
    layout = renderer.device.createBindGroupLayout({ entries })
    cache.layouts.set(key, layout)
  }
  return layout
}

export function getOrCreateSampler(renderer: GpuRenderer, cache: DeviceDynamicCache, slot: DynamicBoundSlot): GPUSampler {
  const filter = slot.filter ?? 'linear'
  const mipmapFilter = isVideoSlot(slot) ? 'linear' : (slot.mipmapFilter ?? 'linear')
  const addr = isVideoSlot(slot) ? 'clamp-to-edge' : (slot.addressMode ?? 'clamp-to-edge')
  const key = `${filter}|${mipmapFilter}|${addr}`
  let sampler = cache.samplers.get(key)
  if (!sampler) {
    sampler = renderer.device.createSampler({
      magFilter: filter,
      minFilter: filter,
      mipmapFilter,
      addressModeU: addr,
      addressModeV: addr,
    })
    cache.samplers.set(key, sampler)
  }
  return sampler
}

function assertCompatibleMeta(primaryName: string, primaryMeta: ManifestDriverMeta, fbMeta: ManifestDriverMeta): void {
  if (fbMeta.needsBackdrop !== primaryMeta.needsBackdrop) {
    throw new Error(
      `createDynamicManifestDriver("${primaryName}"): fallback needsBackdrop (${String(fbMeta.needsBackdrop)}) must match primary (${String(primaryMeta.needsBackdrop)})`,
    )
  }
  if (fbMeta.sampleViewFormat !== primaryMeta.sampleViewFormat) {
    throw new Error(
      `createDynamicManifestDriver("${primaryName}"): fallback sampleViewFormat ("${fbMeta.sampleViewFormat}") must match primary ("${primaryMeta.sampleViewFormat}")`,
    )
  }
  if (fbMeta.attributesKey !== primaryMeta.attributesKey) {
    throw new Error(
      `createDynamicManifestDriver("${primaryName}"): fallback attributes (${fbMeta.attributesKey}) must match primary (${primaryMeta.attributesKey})`,
    )
  }
}

export function assertCompatibleFallbackMaterial(
  primaryName: string,
  primaryMeta: ManifestDriverMeta,
  fallbackDriver: ManifestDriver<never>,
  fallbackMat: GpuMaterial,
  expectedExtra: readonly ExtraAttribute[],
): void {
  const sampleFmt = fallbackDriver.factory.sampleViewFormat ?? 'rgba8unorm-srgb'
  if (Boolean(fallbackMat.needsBackdrop) !== primaryMeta.needsBackdrop) {
    throw new Error(
      `createDynamicManifestDriver("${primaryName}"): fallback needsBackdrop must match primary (${String(primaryMeta.needsBackdrop)})`,
    )
  }
  if (sampleFmt !== primaryMeta.sampleViewFormat) {
    throw new Error(
      `createDynamicManifestDriver("${primaryName}"): fallback sampleViewFormat ("${sampleFmt}") must match primary ("${primaryMeta.sampleViewFormat}")`,
    )
  }
  const describe = (attributes: readonly ExtraAttribute[]) => attributes.map(({ location, stride, source }) => `${location}:${stride}${source ? `:${source}` : ''}`).join(',')
  const actualExtra = describe(fallbackMat.extraAttributes ?? [])
  if (actualExtra !== describe(expectedExtra)) {
    throw new Error(
      `createDynamicManifestDriver("${primaryName}"): fallback extra attributes (${actualExtra}) must match primary (${describe(expectedExtra)})`,
    )
  }
}

export function resolveFallbackDriver<TValues>(
  primaryManifest: MaterialManifest<TValues>,
  hasVideoSlots: boolean,
  fallback: DynamicManifestFallback<TValues> | undefined,
): ManifestDriver<TValues> | null {
  if (!fallback) return null
  if (!hasVideoSlots) {
    throw new Error(
      `createDynamicManifestDriver("${primaryManifest.name}"): options.fallback requires at least one kind: "external-texture" or "video-copy" slot`,
    )
  }
  const primaryMeta = manifestDriverMeta(primaryManifest)
  if ('factory' in fallback) {
    const fbMeta = getManifestDriverMeta(fallback.factory)
    if (fbMeta) assertCompatibleMeta(primaryManifest.name, primaryMeta, fbMeta)
    // SAFETY: fallback ManifestDrivers either accept TValues or ignore customUniforms when typed as empty.
    return fallback as ManifestDriver<TValues>
  }
  assertCompatibleMeta(primaryManifest.name, primaryMeta, manifestDriverMeta(fallback))
  // SAFETY: MaterialManifest<Record<string, never>> produces a no-op writeUniforms compatible with ManifestDriver<TValues>.
  return createManifestDriver(fallback as MaterialManifest<TValues>)
}
