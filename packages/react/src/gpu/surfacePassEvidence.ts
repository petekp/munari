// Pass evidence — what one GPU pass receipt proves about a Surface: that the
// scene presented its current capture, which proves its readiness and lets the
// page release its hold.
//
// The law: only a receipt for the current registration's uploaded capture
// counts, and an empty pass proves nothing (decisions.md #111).
//
// Ownership: `surfaceTick.ts` records a Surface's own draw here; a draw that
// samples the capture elsewhere records through `recordSampledDraw`.

import { crossingDraws, presentationRoute, readinessProve, readinessSettled, surfaceEpochCurrent } from '@munari/core'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'
import type { GpuPassReceipt, GpuSurfaceTexture } from './webgpu'

export function showsCurrentCapture<T>(surface: SurfaceRuntime<T>, acquiredEpoch: number, tex: GpuSurfaceTexture): boolean {
  return tex.uploaded() && surfaceEpochCurrent(surface.identity, acquiredEpoch)
}

/**
 * Moves a held element's stopped motion to the copy a color draw just showed
 * (decisions.md #125). A native paint's first upload can still hold the paint
 * before it, so the motion waits for its upload one frame later (#60).
 */
export function followDrawnCopy<T>(surface: SurfaceRuntime<T>): void {
  if (surface.gpu.upload.extraUploads === 0) surface.copy?.followShownCopy()
}

/**
 * Records a draw that sampled the capture of a Surface drawn nowhere in the
 * scene. That draw is the Surface's presenter, so it proves the lift and
 * releases the page exactly as the Surface's own draw would.
 */
export function recordSampledDraw<T>(surface: SurfaceRuntime<T>, acquiredEpoch: number, tex: GpuSurfaceTexture, receipt: GpuPassReceipt): void {
  if (!showsCurrentCapture(surface, acquiredEpoch, tex)) return
  if (receipt.colorWritten && receipt.triangles > 0 && crossingDraws(surface.crossing.phase).gl) {
    surface.gpu.shownReadAt = tex.uploadedReadAt()
    followDrawnCopy(surface)
  }
  recordPresentation(surface, receipt)
}

export function recordPresentation<T>(surface: SurfaceRuntime<T>, receipt: GpuPassReceipt): void {
  const route = presentationRoute(
    { defaultFramebuffer: true, colorWrite: receipt.colorWritten, depthWrite: receipt.depth?.depthWrite ?? false, stencilWrite: false, drawable: receipt.triangles > 0 },
    true,
  )
  if (route === 'empty') return
  const readiness = surface.readiness
  surface.readiness = readinessProve(readiness, surface.id, readiness.lifetime)
  if (readinessSettled(surface.readiness) !== readinessSettled(readiness)) surface.publishStatus()
  if (route === 'now' && surface.crossing.phase === 'gl' && surface.pageHeld) {
    surface.pageHeld = false
    surface.syncDomHold()
  }
}
