// Canvas scroll — whether a scroll makes a resting canvas draw, on both bindings.
//
// The law (decisions/canvas-frames.md #153): a scroll of the page, or of a box
// around or over the canvas, draws only what it changed. That is a card whose
// page box moved against the canvas, or a scene that can depend on where the
// canvas or its content stands. A canvas outside the window draws nothing, and
// catches up when it comes in.
//
// The fault: /gpu drew a small canvas 20 times for 20 scrolls of an unrelated
// box, and a large one 0 times for a box inside it, so cards that an app placed
// by that box stood 100 px behind. three.js did the same with SceneSurfaces,
// and drew with the canvas far outside the window (M5, headless Chrome,
// 2026-12-27).
//
// Ownership: each binding listens once per canvas and says what its scene
// shows. This module reads the boxes, and remembers for a three.js canvas
// whether its last frame read the canvas's place.

export interface Box { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

/** A canvas's memory of the changes it did not draw while it stood outside the window. */
export interface CanvasInView {
  missed: boolean
}

/** Half of Chrome's and Safari's 1/64 px layout step apart is the same place. */
const SAME_PLACE_PX = 1 / 128

type Rect = Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>

/** Where a page box stands on a canvas, and the size of both. */
export type PlaceOnCanvas = readonly number[]

export function placeOnCanvas(box: Rect, canvas: Rect): PlaceOnCanvas {
  return [box.left - canvas.left, box.top - canvas.top, box.width, box.height, canvas.width, canvas.height]
}

export function samePlace(a: PlaceOnCanvas, b: PlaceOnCanvas): boolean {
  return a.every((value, index) => Math.abs(value - (b[index] ?? Infinity)) <= SAME_PLACE_PX)
}

const placeReads = new WeakSet<HTMLCanvasElement>()

/** Records that what `canvas` shows was placed by where it stands in the window. */
export function notePlaceRead(canvas: HTMLCanvasElement): void {
  placeReads.add(canvas)
}

/** Whether anything read `canvas`'s place since the last call. The next frame reads it again. */
export function takePlaceRead(canvas: HTMLCanvasElement): boolean {
  return placeReads.delete(canvas)
}

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

/** Whether scrolling `target` carries `canvas` along. The page's own scroll does, also past a fixed canvas, which then stays where it was. So does a move that no scroll reported, which has no target. */
export function scrollCarries(target: EventTarget | null | undefined, canvas: Element): boolean {
  return !(target instanceof Element) || target.contains(canvas)
}

/** Whether the box that scrolled lies over `canvasBox`, so its content moved against the canvas. */
export function scrolledOver(target: EventTarget | null | undefined, canvasBox: Box): boolean {
  return target instanceof Element && overlaps(target.getBoundingClientRect(), canvasBox)
}

/** Whether any of a box shows in the window. */
export function inWindow(box: Box): boolean {
  return overlaps(box, { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight })
}

/** Whether to draw now. Outside the window the answer is no, and a change found there is drawn once the canvas is back. */
export function drawsInView(canvas: CanvasInView, canvasBox: Box, changed: (canvasBox: Box) => boolean): boolean {
  if (inWindow(canvasBox)) return canvas.missed || changed(canvasBox)
  canvas.missed ||= changed(canvasBox)
  return false
}
