// Surface upload — the first pass of a /gpu frame: each Surface's capture
// lands in its store, and the material its draw will present is chosen.
//
// The law: every Surface uploads before any Surface runs `onFrame` or emits a
// draw, so a sampler's `onFrame` reads a lender's `ready()` and `boxRect()`
// for the texture its draw samples. Ticked one Surface at a time, a sampler
// registered before its lender saw `ready() === false` on the frame its draw
// first showed the lender (SurfaceTexture.test.tsx, 2026-12-12).
//
// Ownership: `gpuEngine.ts` `tickSurfaces` runs this pass and then the tick
// (`surfaceTick.ts`), which takes the step this pass returned.

import { chromeEquals, measureSurfaceChrome } from '@munari/core'
import { hostInternals } from './host'
import { storeUploadsMips, syncUploadIfNeeded, uploadNewPaint } from './surfaceDom'
import { usesUnlitSurfaceShader } from './manifest'
import { panelOf } from './gpuGeometry'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'
import { effectsLetShow } from './surfaceEffects'
import { awaitsCapture, dropPadHold, landPadHold, landPadShrink } from './surfacePadHold'
import { retainSurfaceView, type SurfaceMaterialPresentation, type SurfaceMaterialSlot } from './surfaceMaterialSlot'
import type { SurfaceTick } from './surfaceTick'
import type { GpuMaterial, GpuSurfaceTexture } from './webgpu'

/**
 * A material shows only once the draws beside its card can draw with it: the pad under a material that draws the box
 * alone over a padded store (decisions.md #97), and the Surface's effects, which hold it for a limited time.
 */
export function besideReady<T>(surface: SurfaceRuntime<T>, mat: GpuMaterial, tex: GpuSurfaceTexture, nowMs: number): boolean {
  // Asked before the pad answers, so both build at once.
  const effectsReady = effectsLetShow(surface, mat, nowMs)
  return effectsReady && (!tex.padded() || usesUnlitSurfaceShader(mat) || surface.gpu.padDraw?.drawsUnder(mat) === true)
}

function materialForCapture<T>(
  tick: SurfaceTick<T>, tex: GpuSurfaceTexture, slot: SurfaceMaterialSlot,
): SurfaceMaterialPresentation {
  const { source, surface } = tick
  const { gpu: state, props } = surface
  const previous = state.uploadedMaterial
  const capture = state.bodyCapture
  if (previous && capture && awaitsCapture(surface, source, capture)) return previous
  const held = previous ?? slot
  const mips = storeUploadsMips(props.resolution, source.scale())
  landPadShrink(surface, source)
  const padCapture = state.padCapture
  if (padCapture) {
    if (!landPadHold(surface, source, tick.engine, tex, padCapture, mips)) return held
  } else {
    const newPaint = source.painted() && source.paintCount() !== state.upload.lastPaint
    const chrome = newPaint ? measureSurfaceChrome(props.chromeEl ?? source.element, state.upload.chrome) : state.upload.chrome
    const chromeMoved = !chromeEquals(chrome, state.upload.chrome)
    if (chromeMoved && tick.engine.holdsPaintForChrome(surface, chrome)) return held
    if (uploadNewPaint(source, tex, state.upload, mips) || chromeMoved) state.upload.chrome = chrome
  }
  tick.engine.updateSurfaceGeometry(surface)
  if (previous && capture && tex.uploadedRead() < capture.read) return previous
  if (capture) {
    state.bodyCapture = null
    surface.reconcileWorkClaim()
  }
  return presentMaterial(surface, tex, slot, tick.frame.nowMs)
}

// A material switch shows the new material once the draws beside the card can draw with it.
function presentMaterial<T>(surface: SurfaceRuntime<T>, tex: GpuSurfaceTexture, slot: SurfaceMaterialSlot, nowMs: number): SurfaceMaterialPresentation {
  const { gpu: state } = surface
  const previous = state.uploadedMaterial
  const shown = slot.shown
  if (shown === previous?.shown) return slot
  const besideShows = besideReady(surface, shown.material, tex, nowMs)
  if (previous && !besideShows) return previous
  if (shown.material.isReady() && besideShows) {
    state.uploadedMaterial = retainSurfaceView(shown)
    if (previous) {
      const internal = hostInternals.get(surface.inputs.host)
      if (internal) internal.deferDispose(previous.release)
      else previous.release()
    }
  }
  return slot
}

/**
 * What a Surface's upload left for its tick: the material its draw presents, or
 * null for a Surface drawn nowhere in the scene, with the inputs it was cut from.
 */
export interface SurfaceCaptureStep {
  readonly presentation: SurfaceMaterialPresentation | null
  readonly tex: GpuSurfaceTexture
  readonly materialSlot: SurfaceMaterialSlot | null
  readonly drawInScene: boolean
}

// An earlier Surface's onFrame can re-render this one synchronously between
// the upload and the tick. A material that render replaced is released at once,
// so a step cut from the old texture, material or `drawInScene` is cut again.
export function captureStepCurrent<T>(surface: SurfaceRuntime<T>, step: SurfaceCaptureStep): boolean {
  return step.tex === surface.gpu.tex && step.materialSlot === surface.gpu.materialSlot && step.drawInScene === surface.props.drawInScene
}

/** Uploads a Surface's capture for this frame, inside `Surface.upload`. */
export function uploadSurfaceCapture<T>(tick: SurfaceTick<T>): SurfaceCaptureStep | null {
  const { surface } = tick
  const { tex, materialSlot } = surface.gpu
  const { drawInScene, resolution, chromeEl } = surface.props
  materialSlot?.finish?.setPanel(panelOf(tick.lighting) !== undefined)
  if (!tex || !surface.gpu.geo || (drawInScene && !materialSlot)) return null
  const presentation = drawInScene && materialSlot ? materialForCapture(tick, tex, materialSlot) : null
  if (!presentation) {
    dropPadHold(surface, tick.engine)
    syncUploadIfNeeded(tick.source, tex, resolution, chromeEl, surface.gpu.upload)
  }
  return { presentation, tex, materialSlot, drawInScene }
}
