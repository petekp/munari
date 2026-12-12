// Surface texture handle — the capture a Surface lends other materials through `textureRef`.
//
// The law: `getView` returns the capture only to the Surface's own renderer,
// in its stored sRGB encoding, and `boxRect` says where the box lies in it.
// For a Surface drawn nowhere `getView` also registers the draw being bound,
// so the draws that sample the texture present it (`decisions.md #95`).
//
// Ownership: `Surface.tsx` owns the capture and the crossing; this module owns
// the handle's contract.

import { useImperativeHandle, type Ref } from 'react'
import type { GpuHost } from './host'
import type { GpuPassReceipt, GpuRenderer, GpuSurfaceTexture } from './webgpu'

/** A Surface's capture texture, for a material that is not the Surface's own to sample. */
export interface SurfaceTexture {
  /**
   * The capture on `renderer`, in the stored sRGB encoding a Surface's own
   * material samples, or null before its first upload. A draw that samples it
   * calls this each frame, which is how a Surface with `drawInScene={false}`
   * learns that a draw shows it.
   */
  readonly getView: (renderer: GpuRenderer) => GPUTextureView | null
  /** Whether the capture has uploaded, so `getView` returns a view. */
  readonly ready: () => boolean
  /**
   * Where the Surface's box lies in that texture, in fractions of the texture
   * from its top-left corner: `[left, top, width, height]`. The texture can
   * hold more than the box: a pad for ink outside it, or a paint at an earlier
   * size. A draw samples box point `uv` (top-left origin) at
   * `[left + uv.x * width, top + uv.y * height]`. Null before the first upload.
   */
  readonly boxRect: () => readonly [number, number, number, number] | null
}

export function useSurfaceTextureHandle(
  textureRef: Ref<SurfaceTexture | null> | undefined,
  host: GpuHost,
  readTexture: () => GpuSurfaceTexture | null,
  readSize: () => readonly [number, number] | null,
  presentedBySampling: () => ((receipt: GpuPassReceipt) => void) | null,
): void {
  useImperativeHandle(textureRef, (): SurfaceTexture => ({
    getView(renderer) {
      const tex = readTexture()
      if (!tex?.uploaded() || renderer !== host.renderer) return null
      const record = presentedBySampling()
      if (record) renderer.onSamplingDrawComplete(record)
      return tex.view('rgba8unorm')
    },
    ready: () => Boolean(readTexture()?.uploaded()),
    boxRect() {
      const tex = readTexture()
      const size = readSize()
      if (!tex?.uploaded() || !size) return null
      const [left, top] = tex.origin()
      const [width, height] = tex.share(size)
      return [left, top, width, height]
    },
  }), [host, readTexture, readSize, presentedBySampling])
}
