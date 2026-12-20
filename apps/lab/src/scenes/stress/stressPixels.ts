// Stress pixels — reads what a WebGPU canvas drew at a client point.
//
// The law: a WebGPU canvas's texture is valid to read only in the task that
// rendered it; once the browser presents, the read returns nothing useful
// (platform behavior that instruments/canvasPixels.ts measured 2026-10-09).
// So a reader copies the canvas right after a synchronous draw: after
// `stepGpuFrame` on a `frameloop="manual"` /gpu canvas, or inside a wrapped
// `renderer.render` on the three.js binding.
//
// Ownership: sections choose when to read; this module maps a client point to
// the drawing buffer and reads one opaque color.

const readback = document.createElement('canvas')
const readbackContext = readback.getContext('2d', { willReadFrequently: true })

export type CanvasRead = (clientX: number, clientY: number) => readonly [number, number, number, number]

/** Copies `canvas` now and returns a reader of its pixels at client points. */
export function snapshotCanvas(canvas: HTMLCanvasElement): CanvasRead {
  if (!readbackContext) throw new Error('A 2D context is needed to read the canvas back')
  readback.width = canvas.width
  readback.height = canvas.height
  readbackContext.clearRect(0, 0, readback.width, readback.height)
  readbackContext.drawImage(canvas, 0, 0)
  const rect = canvas.getBoundingClientRect()
  const scaleX = canvas.width / Math.max(1, rect.width)
  const scaleY = canvas.height / Math.max(1, rect.height)
  return (clientX, clientY) => {
    const x = Math.floor((clientX - rect.left) * scaleX)
    const y = Math.floor((clientY - rect.top) * scaleY)
    const [r = 0, g = 0, b = 0, a = 0] = readbackContext.getImageData(x, y, 1, 1).data
    return [r, g, b, a]
  }
}

/** Euclidean distance between two colors' RGB channels. */
export function colorDistance(a: readonly number[], b: readonly number[]): number {
  return Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0), (a[2] ?? 0) - (b[2] ?? 0))
}

/** Whether `read` is opaque and nearer `expected` than `other`. */
export function drewColor(read: readonly number[], expected: readonly number[], other: readonly number[]): boolean {
  return (read[3] ?? 0) === 255 && colorDistance(read, expected) < colorDistance(read, other)
}

/** The client center of an element's box. */
export function centerOf(element: Element) {
  const rect = element.getBoundingClientRect()
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}
