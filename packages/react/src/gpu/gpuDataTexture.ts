// GPU data texture — a per-renderer byte texture (`r8unorm` or `rgba8unorm`)
// that a dynamic driver's `texture-2d` slot binds.
//
// The law: `update` only records the newest bytes; `getView` uploads them once
// per renderer, at the draw that asks, and reallocates when the size changes,
// destroying the old texture after the frame that may have bound it submits.
// The texture lives until `dispose`; a renderer's dispose hook frees only the
// copy of a renderer that goes first (dynamicTextures.ts).
//
// Ownership: `@petepetrash/munari/gpu`.

import type { GpuRenderer } from './gpuGeometry'
import { GPU_TEXTURE_USAGE_COPY_DST, GPU_TEXTURE_USAGE_TEXTURE_BINDING } from './gpuConstants'
import { retireGpuResource } from './gpuRetire'

export interface GpuDataTexture {
  readonly update: (width: number, height: number, data: Uint8Array<ArrayBuffer>) => void
  readonly getView: (renderer: GpuRenderer) => GPUTextureView | null
  readonly dispose: () => void
}

/** Allocates a per-renderer byte texture (`r8unorm` or `rgba8unorm`) updated from CPU arrays. */
export function createGpuDataTexture(format: 'r8unorm' | 'rgba8unorm' = 'rgba8unorm'): GpuDataTexture {
  let latest: { readonly width: number; readonly height: number; readonly data: Uint8Array<ArrayBuffer>; readonly version: number } | null =
    null
  let versionSeq = 0
  const perRenderer = new Map<
    GpuRenderer,
    { device: GPUDevice; texture: GPUTexture; view: GPUTextureView; width: number; height: number; uploadedVersion: number; release: () => void }
  >()

  const bpp = format === 'r8unorm' ? 1 : 4

  return {
    update(width, height, data) {
      versionSeq += 1
      latest = { width: Math.max(1, width), height: Math.max(1, height), data, version: versionSeq }
    },
    getView(renderer) {
      const spec = latest
      if (!spec) return null
      let slot = perRenderer.get(renderer)
      if (!slot || slot.width !== spec.width || slot.height !== spec.height) {
        // A shadow mask pass binds its view at the Surface's tick, and the frame encodes it after every tick, so
        // the old texture retires through gpuRetire.ts and stays alive until the open frame submits.
        retireGpuResource(renderer.device, slot?.texture)
        const texture = renderer.device.createTexture({
          size: [spec.width, spec.height],
          format,
          usage: GPU_TEXTURE_USAGE_TEXTURE_BINDING | GPU_TEXTURE_USAGE_COPY_DST,
        })
        const release =
          slot?.release ??
          renderer.onDispose(() => {
            retireGpuResource(renderer.device, perRenderer.get(renderer)?.texture)
            perRenderer.delete(renderer)
          })
        slot = { device: renderer.device, texture, view: texture.createView(), width: spec.width, height: spec.height, uploadedVersion: -1, release }
        perRenderer.set(renderer, slot)
      }
      if (slot.uploadedVersion !== spec.version) {
        renderer.device.queue.writeTexture(
          { texture: slot.texture },
          spec.data,
          { bytesPerRow: spec.width * bpp, rowsPerImage: spec.height },
          [spec.width, spec.height],
        )
        slot.uploadedVersion = spec.version
      }
      return slot.view
    },
    dispose() {
      for (const slot of perRenderer.values()) {
        slot.release()
        retireGpuResource(slot.device, slot.texture)
      }
      perRenderer.clear()
    },
  }
}
