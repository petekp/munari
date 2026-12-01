// Video binding helpers for `@petepetrash/munari/gpu` — owns
// `DynamicTextureSlot` types, `HTMLVideoElement` / `VideoFrame` readiness guards,
// static fallback compatibility validation, `@group(1)` layouts and samplers,
// and `importExternalTexture()`.
//
// The law: a `GPUExternalTexture` is valid only for the JS task in which it was
// imported, and an ordinary 2D `GPUTextureView` cannot satisfy an
// `externalTexture` layout binding. Layout and pipeline keys therefore carry the
// WGSL binding type, and every external slot imports in the draw task
// (`decisions.md #85`).
//
// Ownership: `@petepetrash/munari/gpu` (`dynamicTextures.ts`,
// `videoDrawCoordinator.ts` and `videoCopy.ts` consume this module).

import { GPU_TEXTURE_USAGE, type GpuMaterial, type GpuRenderer } from './gpuGeometry'
import {
  createManifestDriver,
  getManifestDriverMeta,
  manifestDriverMeta,
  type ManifestDriver,
  type ManifestDriverMeta,
  type MaterialManifest,
} from './manifest'

const GPU_SHADER_STAGE_VF = 0x3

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

export type DynamicTextureSlot = DynamicTexture2DSlot | DynamicVideoSlot

export type DynamicManifestFallback<TValues> =
  | ManifestDriver<TValues>
  | ManifestDriver<Record<string, never>>
  | MaterialManifest<TValues>
  | MaterialManifest<Record<string, never>>

export interface CreateDynamicManifestDriverOptions<TValues> {
  readonly fallback?: DynamicManifestFallback<TValues>
}

export function isExternalTextureSlot(slot: DynamicTextureSlot): slot is DynamicExternalTextureSlot {
  return slot.kind === 'external-texture'
}

export function isVideoSlot(slot: DynamicTextureSlot): slot is DynamicVideoSlot {
  return slot.kind === 'external-texture' || slot.kind === 'video-copy'
}

// Keyed by WGSL binding type, not slot kind: a `video-copy` slot binds the same
// `texture_2d<f32>` as a 2D slot, so the two share layouts and pipelines.
export function slotSignature(slot: DynamicTextureSlot): string {
  return `${isExternalTextureSlot(slot) ? 'ext' : '2d'}:${slot.textureBinding}:${slot.samplerBinding ?? ''}`
}

export function isImportableExternalSource(source: ExternalVideoSource | null): source is ExternalVideoSource {
  if (!source) return false
  if ('videoWidth' in source) {
    return source.readyState >= 2 && source.videoWidth > 0 && source.videoHeight > 0
  }
  if ('codedWidth' in source) {
    return source.codedWidth > 0 && source.codedHeight > 0
  }
  return false
}

const warnedVideoErrors = new WeakMap<ExternalVideoSource, Set<string>>()

export function warnVideoFailure(
  source: ExternalVideoSource,
  operation: 'importExternalTexture' | 'copyExternalImageToTexture',
  name: string,
  message: string,
): void {
  if (process.env.NODE_ENV === 'production') return
  let seen = warnedVideoErrors.get(source)
  if (!seen) {
    seen = new Set()
    warnedVideoErrors.set(source, seen)
  }
  const key = `${operation}:${name}`
  if (seen.has(key)) return
  seen.add(key)
  console.warn(`[munari/gpu] ${operation} failed (${name}): ${message}`)
}

export function videoSize(source: ExternalVideoSource): readonly [number, number] {
  return 'videoWidth' in source ? [source.videoWidth, source.videoHeight] : [source.displayWidth, source.displayHeight]
}

/** Imports a ready `HTMLVideoElement` or `VideoFrame` into WebGPU in the current draw task, returning `null` if unavailable. */
export function importExternalVideoTexture(
  device: GPUDevice,
  source: ExternalVideoSource | null,
  colorSpace?: PredefinedColorSpace,
): GPUExternalTexture | null {
  if (!('importExternalTexture' in device) || !device.importExternalTexture) return null
  if (!isImportableExternalSource(source)) return null
  try {
    return device.importExternalTexture(colorSpace ? { source, colorSpace } : { source })
  } catch (err) {
    warnVideoFailure(
      source,
      'importExternalTexture',
      err instanceof Error ? err.name : 'UnknownError',
      err instanceof Error ? err.message : String(err),
    )
    return null
  }
}

export function getFallbackVideoFrame(holder: { fallbackVideoFrame: VideoFrame | null | undefined }): VideoFrame | null {
  if (holder.fallbackVideoFrame !== undefined) return holder.fallbackVideoFrame
  if (!('VideoFrame' in globalThis) || !globalThis.VideoFrame) {
    holder.fallbackVideoFrame = null
    return null
  }
  try {
    holder.fallbackVideoFrame = new globalThis.VideoFrame(new Uint8Array(16), {
      format: 'RGBA',
      codedWidth: 2,
      codedHeight: 2,
      timestamp: 0,
    })
  } catch {
    holder.fallbackVideoFrame = null
  }
  return holder.fallbackVideoFrame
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
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST,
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
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING,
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
      target.fallbackTex.destroy()
      target.transparentTex.destroy()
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
  slots: readonly DynamicTextureSlot[],
): GPUBindGroupLayout {
  const key = `${hasUniforms}|${slots.map(slotSignature).join(',')}`
  let layout = cache.layouts.get(key)
  if (!layout) {
    const entries: GPUBindGroupLayoutEntry[] = []
    if (hasUniforms) {
      entries.push({ binding: 0, visibility: GPU_SHADER_STAGE_VF, buffer: { type: 'uniform', hasDynamicOffset: false } })
    }
    for (const s of slots) {
      if (s.samplerBinding !== undefined) {
        entries.push({ binding: s.samplerBinding, visibility: GPU_SHADER_STAGE_VF, sampler: { type: 'filtering' } })
      }
      if (isExternalTextureSlot(s)) {
        entries.push({ binding: s.textureBinding, visibility: GPU_SHADER_STAGE_VF, externalTexture: {} })
      } else {
        entries.push({
          binding: s.textureBinding,
          visibility: GPU_SHADER_STAGE_VF,
          texture: { sampleType: 'float', viewDimension: '2d' },
        })
      }
    }
    layout = renderer.device.createBindGroupLayout({ entries })
    cache.layouts.set(key, layout)
  }
  return layout
}

export function getOrCreateSampler(renderer: GpuRenderer, cache: DeviceDynamicCache, slot: DynamicTextureSlot): GPUSampler {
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
  expectedExtraLocations: readonly number[],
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
  const actualExtra = fallbackMat.extraLocations ?? []
  if (
    actualExtra.length !== expectedExtraLocations.length ||
    actualExtra.some((loc, idx) => loc !== expectedExtraLocations[idx])
  ) {
    throw new Error(
      `createDynamicManifestDriver("${primaryName}"): fallback extraLocations (${actualExtra.join(',')}) must match primary (${expectedExtraLocations.join(',')})`,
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

export function buildGroup1Entries(
  slots: readonly DynamicTextureSlot[],
  samplers: readonly (GPUSampler | null)[],
  resources: readonly (GPUTextureView | GPUExternalTexture)[],
  customBuffer: GPUBuffer | null,
): GPUBindGroupEntry[] {
  const entries: GPUBindGroupEntry[] = []
  if (customBuffer) entries.push({ binding: 0, resource: { buffer: customBuffer } })
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i]!
    const samp = samplers[i]
    if (s.samplerBinding !== undefined && samp) {
      entries.push({ binding: s.samplerBinding, resource: samp })
    }
    entries.push({ binding: s.textureBinding, resource: resources[i]! })
  }
  return entries
}
