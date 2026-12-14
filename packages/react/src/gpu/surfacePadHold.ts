// Pad hold — the paint a `/gpu` Surface keeps while its store moves to a new
// pad, and the paint that ends the wait.
//
// The law: a paint whose chrome needs a different pad waits for a paint
// captured at that pad, and the scene keeps the previous paint until it lands
// (decisions.md #97). On a source whose draw trails its paint, the wait also
// covers the frame that commits the pixels (decisions.md #60).
//
// The fault, 2026-12-11 (m2, probe:gpu-pad-transitions): a paint captured at
// the old pad and drawn with the new chrome clipped a hover's first outline
// (3,418 of 24,674 px), and snapDOM's carried raster smeared its edge texels
// across a grown pad (64 px). On 2026-12-13 a hold that landed with the
// chrome read when the pad moved drew a focus outline over twins painted for
// the hover's outline: 2 px off the settled picture for 3 frames under
// SwiftShader (hover-focus, m2 and the hosted runner).
//
// Ownership: `surfaceSlots.ts` starts a hold when it moves the pad; this
// module ends it; `surfaceTick.ts` asks it each frame.

import { measureSurfaceChrome, type DomTextureSource } from '@munari/core'
import { uploadNewPaint } from './surfaceDom'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'
import type { AwaitedCapture } from './surfaceResources'
import type { GpuEngine } from './gpuEngine'
import type { GpuSurfaceTexture } from './webgpu'

/**
 * Uploads the paint a pad hold awaits once it, the pad and the twins its
 * chrome needs are ready; false while the scene keeps the previous paint. The
 * chrome is read on the frame that first sees the paint, as for any paint, so
 * a chrome change made after the pad moved waits for its own pad and twins.
 * The paint for the new pad uploads before the store moves again, so a pad
 * that keeps changing still shows each paint captured for it.
 */
export function landPadHold<T>(
  surface: SurfaceRuntime<T>, source: DomTextureSource, engine: GpuEngine, tex: GpuSurfaceTexture,
  padCapture: NonNullable<SurfaceRuntime<T>['gpu']['padCapture']>, mips: boolean,
): boolean {
  const state = surface.gpu
  if (awaitsCapture(surface, source, padCapture)) return false
  const chrome = measureSurfaceChrome(surface.props.chromeEl ?? source.element, state.upload.chrome)
  const needsTwins = engine.syncSurfacePad(surface, chrome)
  if (state.padCapture !== padCapture) return false
  if (needsTwins && engine.twinsUnready(surface, chrome)) return false
  state.padCapture = null
  surface.reconcileWorkClaim()
  uploadNewPaint(source, tex, state.upload, mips)
  state.upload.chrome = chrome
  // Releases the pad draw and twins that only the held paint needed.
  engine.syncSurfacePad(surface, chrome)
  return true
}

/** A Surface that stops drawing in the scene drops its pad hold, and the pad draw and twins only the held paint needed. */
export function dropPadHold<T>(surface: SurfaceRuntime<T>, engine: GpuEngine): void {
  if (!surface.gpu.padCapture) return
  surface.gpu.padCapture = null
  surface.reconcileWorkClaim()
  engine.syncSurfacePad(surface)
}

/**
 * Whether the scene still waits for `capture`: for its read, then on a
 * source whose draw trails its paint, for the frame that commits its pixels
 * (decision #60). Called once per canvas frame, it counts canvas frames, as
 * the root binding does, so a `frameloop="manual"` host settles the wait by
 * stepping alone.
 */
export function awaitsCapture<T>(surface: SurfaceRuntime<T>, source: DomTextureSource, capture: AwaitedCapture): boolean {
  const paint = source.currentPaint()
  if (!paint || paint.read < capture.read) return true
  if (!source.drawTrailsPaint || capture.nativeFrame === 'ready') return false
  if (capture.nativeFrame === 'counting') {
    capture.nativeFrame = 'ready'
    return false
  }
  capture.nativeFrame = 'counting'
  surface.reconcileWorkClaim()
  return true
}
