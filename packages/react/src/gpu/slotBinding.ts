// Slot binding helpers for `@petepetrash/munari/gpu` — the kind guard, the `@group(1)`
// entries and the external video import that the driver and its lazily loaded video
// modules both run.
//
// The law: this module has no runtime imports, only type imports. A dynamic chunk that
// imports a module with its own imports makes the bundler pull those modules out of
// the page's entry chunk, and a page with no video slot pays for the extra chunks.
// `videoDrawCoordinator.ts` importing `externalTexture.ts` did this: it moved
// `gpuGeometry` and the preload helper into their own chunks, and the loaded gzip of a
// page with a 2D slot grew from 83,575 B to 84,096 B instead of shrinking (Vite 8.2.0,
// 2026-12-01, `instruments/payload`, `decisions.md #85`).
//
// Ownership: `@petepetrash/munari/gpu` (`externalTexture.ts`, `dynamicTextures.ts`,
// `videoDrawCoordinator.ts` and `videoCopy.ts` consume this module).

import type {
  DynamicExternalTextureSlot,
  DynamicTextureSlot,
  ExternalVideoSource,
} from './externalTexture'

export function isExternalTextureSlot(slot: DynamicTextureSlot): slot is DynamicExternalTextureSlot {
  return slot.kind === 'external-texture'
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
