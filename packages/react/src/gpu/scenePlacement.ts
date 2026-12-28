// Scene placement — a Surface in the scene follows its page slot between
// draws, and the native pointer route follows the canvas.
//
// The law (decisions/surface.md #42): one shared frame observer reads where
// the slot and the canvas stand, because a layout shift moves them with no
// scroll, resize or draw to report it. A slot that moved against the canvas
// leaves the drawn content in the wrong place, so it takes a draw, unless the
// canvas stands outside the window (decisions/canvas-frames.md #153). A canvas
// that moved together with its slots leaves the drawing right but the native
// route's host behind: that host is fixed to the viewport, while the drawn
// content moves with the canvas. Re-placing the host needs no draw, so a
// scroll stays draw-free (decisions/canvas-frames.md #86).
//
// The fault, measured 2026-12-10 on m2 (Chrome 159, a /gpu Surface on its
// default pointer route): after an 80 px layout shift above the canvas, no
// draw ran for 500 ms, the host stayed at the content's old place, and a
// trusted click on the drawn button reached nothing. A 120 px scroll of a
// canvas taller than the viewport left the host behind the same way. A 40 px
// shift of the slot alone left the content drawn at its old place.
//
// Ownership: the hold sync starts and stops each Surface's watch, and runs
// again whenever a Surface's resources start on a canvas. The canvas decides
// whether to draw or to re-place the host (`followPlacement`).

import { watchSurfacePlacement } from '../primitives/surface/surfacePlacement'
import type { GpuHost } from './host'
import type { SurfaceHoldState } from './surfaceResources'

/** The canvas box's left and top, then the slot's left, top, width and height measured from that box. */
type Placement = readonly [number, number, number, number, number, number]

interface SceneWatch {
  slot: HTMLElement
  resized: () => void
  readonly host: GpuHost
  stop: () => void
}

// Keyed by the canvas element, not its host: the default host lives for the
// page, and a named host outlives its canvas while a Surface beside the
// canvas stays registered, so a host-keyed follower kept an unmounted canvas reachable
// (m2, Chrome 159, 2026-12-10: one detached WebGPU canvas after GC).
const followers = new WeakMap<HTMLCanvasElement, (contentMoved: boolean) => void>()
/** The canvases waiting for their follower, and whether a slot moved against each. */
const waiting = new Map<HTMLCanvasElement, boolean>()
const watches = new WeakMap<SurfaceHoldState, SceneWatch>()

/** Sets what a canvas does after it moved with its slots, or, with `contentMoved`, after a slot moved against it. */
export function followPlacement(canvas: HTMLCanvasElement, follow: (contentMoved: boolean) => void): void {
  followers.set(canvas, follow)
}

// One microtask per moved canvas, so a follower that throws cannot skip the
// others: a shared loop left the next canvas's host 70 px from its content.
function reportPlacement(canvas: HTMLCanvasElement, contentMoved: boolean): void {
  const reported = waiting.get(canvas)
  waiting.set(canvas, contentMoved || reported === true)
  if (reported !== undefined) return
  queueMicrotask(() => {
    const moved = waiting.get(canvas) === true
    waiting.delete(canvas)
    followers.get(canvas)?.(moved)
  })
}

function readPlacement(canvasBox: Element | null | undefined, slot: Element): Placement | null {
  if (!canvasBox) return null
  const c = canvasBox.getBoundingClientRect()
  const s = slot.getBoundingClientRect()
  return [c.left, c.top, s.left - c.left, s.top - c.top, s.width, s.height]
}

/** Watches one Surface's slot and canvas until the slot leaves the document or the watch is stopped. */
function watchScene(host: GpuHost, watch: SceneWatch, onEnd: () => void): () => void {
  // The scroll window translates the canvas inside its parent, so the parent's box is the one that follows the page.
  const canvasBox = () => host.canvas?.parentElement
  let placed: Placement | null = null
  const stop = watchSurfacePlacement([() => watch.slot, canvasBox], () => {
    if (!watch.slot.isConnected) {
      stop()
      onEnd()
      return
    }
    const before = placed
    placed = readPlacement(canvasBox(), watch.slot)
    if (!before || !placed) return
    const slotMoved = placed[2] !== before[2] || placed[3] !== before[3] || placed[4] !== before[4] || placed[5] !== before[5]
    const canvasMoved = placed[0] !== before[0] || placed[1] !== before[1]
    const slotResized = placed[4] !== before[4] || placed[5] !== before[5]
    if (slotResized) watch.resized()
    if ((slotMoved || canvasMoved) && host.canvas) reportPlacement(host.canvas, slotMoved)
  })
  return stop
}

/** Keeps one placement watch for a Surface while its content is in the scene. */
export function syncScenePlacement(key: SurfaceHoldState, host: GpuHost, slot: HTMLElement | null, inScene: boolean, resized: () => void): void {
  const current = watches.get(key)
  if (current && inScene && slot && current.host === host) {
    current.slot = slot
    current.resized = resized
    return
  }
  endScenePlacement(key)
  if (!inScene || !slot) return
  const watch: SceneWatch = { slot, host, resized, stop: () => {} }
  watch.stop = watchScene(host, watch, () => watches.delete(key))
  watches.set(key, watch)
}

/** Stops a Surface's placement watch when its resources end, which no hold sync reports. */
export function endScenePlacement(key: SurfaceHoldState): void {
  watches.get(key)?.stop()
  watches.delete(key)
}
