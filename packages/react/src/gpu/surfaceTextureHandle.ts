// Surface texture handle — the capture a Surface lends other materials through `textureRef`.
//
// The law: `getView` returns the capture only to the Surface's own renderer,
// in its stored sRGB encoding, and `boxRect` says where the box lies in it.
// For a Surface drawn nowhere `getView` also registers the draw being bound,
// and the Surface that draw belongs to, so the draws that sample the texture
// present it (`decisions.md #95`).
//
// Ownership: `Surface.tsx` owns the capture and the crossing; this module owns
// the handle's contract.

import { useImperativeHandle, type Ref } from 'react'
import type { GpuHost } from './host'
import type { GpuPassReceipt, GpuRenderer, GpuSurfaceTexture } from './webgpu'
import type { SurfaceCaptureScale } from '../primitives/surface/surfaceCaptureScaleTypes'

/** A Surface's capture texture, for a material that is not the Surface's own to sample. */
export interface SurfaceTexture {
  /**
   * The capture on `renderer`, in the stored sRGB encoding a Surface's own
   * material samples, or null before its first upload. A draw that samples it
   * calls this each frame, which is how a Surface with `drawInScene={false}`
   * learns that a draw shows it. A color draw by the same Surface without the
   * call tells it that the draw no longer shows it.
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
  /**
   * The scale the capture is rasterized at: texture texels per CSS pixel of the
   * Surface's box, on each axis. Null until the Surface has a source. Sharp
   * content needs it to equal the canvas pixels one CSS pixel covers where the
   * Surface is drawn: the canvas's pixel ratio for a Surface drawn 1:1.
   * Lower means the draw enlarges the capture and softens it. It changes when
   * the store is cut again, and after a rise the texture holds the old capture
   * enlarged until the next capture lands. Read it in `onFrame`, not in render.
   */
  readonly captureScale: () => SurfaceCaptureScale | null
}

export function useSurfaceTextureHandle(
  textureRef: Ref<SurfaceTexture | null> | undefined,
  host: GpuHost,
  readTexture: () => GpuSurfaceTexture | null,
  readSize: () => readonly [number, number] | null,
  readScale: () => SurfaceCaptureScale | null,
  presentedBySampling: () => ((receipt: GpuPassReceipt, presenter: string | undefined, shown: boolean) => void) | null,
): void {
  useImperativeHandle(textureRef, (): SurfaceTexture => ({
    getView(renderer) {
      if (renderer !== host.renderer) return null
      const tex = readTexture()
      const view = tex?.uploaded() ? tex.view('rgba8unorm') : null
      // A draw that binds a placeholder reports it too: the receipt says whether the draw showed this Surface.
      const record = presentedBySampling()
      if (record) renderer.onSamplingDrawComplete((receipt, presenter) => record(receipt, presenter, view !== null))
      return view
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
    captureScale: readScale,
  }), [host, readTexture, readSize, readScale, presentedBySampling])
}
