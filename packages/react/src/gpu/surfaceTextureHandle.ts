// Surface texture handle — the capture a Surface lends other materials through `textureRef`.
//
// The law: `getView` returns the capture only to the Surface's own renderer,
// in its stored sRGB encoding. For a Surface drawn nowhere it also registers
// the draw being bound, so the draws that sample the texture present it
// (`decisions.md #95`).
//
// Ownership: `Surface.tsx` owns the capture and the crossing; this module owns
// the handle's contract.

import { useImperativeHandle, type Ref } from 'react'
import type { GpuHost } from './host'
import type { SurfaceTexture } from './surfaceDom'
import type { GpuPassReceipt, GpuSurfaceTexture } from './webgpu'

export function useSurfaceTextureHandle(
  textureRef: Ref<SurfaceTexture | null> | undefined,
  host: GpuHost,
  readTexture: () => GpuSurfaceTexture | null,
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
  }), [host, readTexture, presentedBySampling])
}
