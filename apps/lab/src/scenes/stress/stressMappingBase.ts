// Stress mapping base — the constants, arrangements and viewport reads the mapping section shares.
//
// Owns the limits and tolerances, the canvas arrangements, the marker colors and the helpers
// that compare a viewport with the canvas rect and a capture scale with a value.

import { type CanvasViewport } from '@petepetrash/munari'
import { CARD_WIDTH } from './stressCard'
import { type DeviceFrame, type Rgba } from './stressScenePixels'

export const ROOT_ID = 'stress-mapping'
export const GPU_ID = 'stress-mapping-gpu'
// Cards per pressure step: 3 at pressure 1, 24 at the cap, enough to fill the
// canvas margins with Surfaces whose placement a resize can move.
export const CARDS_PER_PRESSURE = 3
// Refits per pressure step in the rapid phase, one per frame.
export const REFITS_PER_PRESSURE = 4
export const READY_LIMIT_MS = 10_000
export const SETTLE_LIMIT_MS = 5_000
// A sub-pixel offset off the device grid for the grid itself, so every card's
// page box sits at a fractional CSS position (#22: Chrome snaps the paint).
export const GRID_SHIFT_X = 0.37
export const GRID_SHIFT_Y = 0.29
// The block inside a card: the card pads 6 px, the block is 138 x 28 (stressCard.tsx, stress.css).
export const BLOCK_INSET = 6
export const BLOCK_WIDTH = CARD_WIDTH - 2 * BLOCK_INSET
export const BLOCK_HEIGHT = 28
// The raised plane the marker and carry laws are read on; the same height the
// conformance laws use (tests/conformance/mapping/camera.test.ts).
export const RAISED_Z = 96
// A plane is in front of the camera only below cameraZ; a fov-75 canvas 130 px
// tall puts the camera 91 px back, so the raised plane is capped at this share
// of the distance.
export const RAISED_SHARE_OF_CAMERA_Z = 0.25

export function raisedPlane(cameraZ: number): number {
  return Math.min(RAISED_Z, cameraZ * RAISED_SHARE_OF_CAMERA_Z)
}
// Markers are 12 world units across: wider than the one device pixel a read hits, narrower than a card.
export const MARKER_SIZE = 12
// Closeness of two readings of one mapping: float error only, no pixel tolerance.
export const MAP_EPSILON = 1e-6
// A capture scale is a ratio of two sizes, so it carries float error: 1.0000000000000004 was read for 1.
export const SCALE_EPSILON = 1e-9
// Two rects count as one within this: the canvas box is set in CSS px and the rect is layout units of 1/64 px.
export const RECT_EPSILON = 0.02
// The canvas element counts as fitted to its box within this: the root canvas takes its box
// rounded to whole CSS px (CI, 2026-12-20: box 711.58x229.42, canvas 712x229), the /gpu canvas
// floors it to whole device px (gpuEngine.ts wholeDevicePixels), and the arrangements' boxes
// differ by 7 px or more, so a canvas still at the previous box fails it.
export const CANVAS_FIT_PX = 1

/** Whether the canvas element's rect is the box, to the whole-px rounding the canvas applies. */
export function canvasFits(canvas: DOMRect, box: CanvasBox): boolean {
  return Math.abs(canvas.left - box.left) <= CANVAS_FIT_PX && Math.abs(canvas.top - box.top) <= CANVAS_FIT_PX
    && Math.abs(canvas.width - box.width) <= CANVAS_FIT_PX && Math.abs(canvas.height - box.height) <= CANVAS_FIT_PX
}
// Capture scales the pinned card is given after it starts at 'auto'.
export const PINNED_RESOLUTIONS = [2, 1.5] as const

export interface Arrangement {
  /** Canvas margin past the card grid: left, top, right, bottom, CSS px. */
  readonly margin: readonly [number, number, number, number]
  readonly fov: number
}

export const ARRANGEMENTS: readonly Arrangement[] = [
  { margin: [24, 24, 24, 24], fov: 42 },
  { margin: [13.37, 7.62, 41.21, 29.8], fov: 24 },
  { margin: [9, 31.5, 17, 11], fov: 75 },
]

export interface CanvasBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export function boxFor(grid: DOMRect, arrangement: Arrangement): CanvasBox {
  const [left, top, right, bottom] = arrangement.margin
  return { left: grid.left - left, top: grid.top - top, width: grid.width + left + right, height: grid.height + top + bottom }
}

export function nearRect(a: CanvasBox, b: CanvasBox): boolean {
  return Math.abs(a.left - b.left) < RECT_EPSILON && Math.abs(a.top - b.top) < RECT_EPSILON
    && Math.abs(a.width - b.width) < RECT_EPSILON && Math.abs(a.height - b.height) < RECT_EPSILON
}

export function describeRect(box: CanvasBox): string {
  return `${box.left.toFixed(2)},${box.top.toFixed(2)} ${box.width.toFixed(2)}x${box.height.toFixed(2)}`
}

/** What is wrong with a viewport against the canvas it describes, or null. */
export function viewportFault(viewport: CanvasViewport | null, canvas: HTMLCanvasElement | null, fov: number | null, distanceOf: (height: number, fov: number) => number): string | null {
  if (!viewport) return 'no viewport'
  if (!canvas) return 'no canvas element'
  const rect = canvas.getBoundingClientRect()
  if (!nearRect(viewport, rect)) return `viewport ${describeRect(viewport)} against canvas ${describeRect(rect)}`
  if (fov === null) return null
  const expected = distanceOf(rect.height, fov)
  if (Math.abs(viewport.cameraZ - expected) > MAP_EPSILON * expected) return `cameraZ ${viewport.cameraZ} against ${expected} for fov ${fov}`
  return null
}

export interface Marker {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly color: 'red' | 'green' | 'blue'
}

// World points set by hand, read back at planeToScreen; offset from the origin so a sign or axis swap shows.
export const WORLD_MARKERS: readonly { x: number; y: number; raised: boolean; color: Marker['color'] }[] = [
  { x: 40, y: -25, raised: false, color: 'blue' },
  { x: -70, y: 33, raised: true, color: 'red' },
]
export const MARKER_COLORS = { red: '#ff0000', green: '#00ff00', blue: '#0000ff' } as const

/** Whether a pixel is the saturated marker color: its channel high, the others low. */
export function isMarkerPixel(pixel: Rgba, color: Marker['color']): boolean {
  const channel = color === 'red' ? 0 : color === 'green' ? 1 : 2
  return pixel[3] === 255 && pixel.every((value, index) => (index === 3 ? true : index === channel ? value > 200 : value < 60))
}

/**
 * Whether a frame shows marker green and blue anywhere on the canvas: the cards carry neither,
 * so they prove the markers drew, wherever they landed.
 */
export function markersDrawn(frame: DeviceFrame, canvas: DOMRect): boolean {
  let green = false
  let blue = false
  for (let y = canvas.top; y < canvas.bottom && !(green && blue); y++) {
    for (let x = canvas.left; x < canvas.right && !(green && blue); x++) {
      const pixel = frame.atClient(x, y)
      green ||= isMarkerPixel(pixel, 'green')
      blue ||= isMarkerPixel(pixel, 'blue')
    }
  }
  return green && blue
}

/** Whether a capture scale is `value` on both axes, within the float error of a ratio of two sizes. */
export function scaleIs(read: readonly [number, number] | null, value: number): boolean {
  return read !== null && Math.abs(read[0] - value) < SCALE_EPSILON && Math.abs(read[1] - value) < SCALE_EPSILON
}

/** Where the nearest pixel of the marker color lies within a window, for the fault detail. */
export function nearestMarkerPixel(frame: DeviceFrame, clientX: number, clientY: number, color: Marker['color']): string {
  const reach = 40
  let best: { dx: number; dy: number } | null = null
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      if (!isMarkerPixel(frame.atClient(clientX + dx, clientY + dy), color)) continue
      if (best === null || Math.hypot(dx, dy) < Math.hypot(best.dx, best.dy)) best = { dx, dy }
    }
  }
  return best ? `nearest ${color} pixel ${best.dx}, ${best.dy} away` : `no ${color} pixel within ${reach} px`
}

export interface SceneApi {
  invalidate(): void
  readonly renderer: { render(...args: never[]): void; readonly domElement: HTMLCanvasElement }
  readonly camera: () => { readonly fov: number; readonly z: number } | null
}
