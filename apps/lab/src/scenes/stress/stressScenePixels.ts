// Stress scene pixels — reads a whole canvas frame in drawing-buffer pixels,
// so a check can ask which device pixel a Surface edge fell on.
//
// The law: a WebGPU canvas is readable only in the task that rendered it
// (stressPixels.ts). A reader therefore copies the whole frame at once, right
// after a synchronous draw, and answers every later question from the copy:
// after `stepGpuFrame` on a manual `/gpu` canvas, or inside a wrapped
// `renderer.render` on the three.js binding. Coordinates are device pixels on
// the page, counted from the document's origin, because the page paints a box
// edge on the device pixel nearest its CSS position and a canvas starts at the
// device pixel nearest its own corner (decisions.md #22).
//
// Ownership: sections choose when to read; this module owns the copy and the
// map from page device pixels to the canvas's buffer.

import { stepGpuFrame } from '@petepetrash/munari/gpu'
import { nextFrame } from './stressHarness'

const readback = document.createElement('canvas')
const readbackContext = readback.getContext('2d', { willReadFrequently: true })

export type Rgba = readonly [number, number, number, number]

export interface DeviceFrame {
  /** Drawing-buffer pixels per CSS pixel, from the buffer and the client box. */
  readonly ratio: number
  /** The page device pixel the canvas's first buffer column and row sit on. */
  readonly originX: number
  readonly originY: number
  /** The pixel at page device coordinates, transparent black outside the canvas. */
  at(deviceX: number, deviceY: number): Rgba
  /** The pixel under a client point's own device pixel. */
  atClient(clientX: number, clientY: number): Rgba
}

const OUTSIDE: Rgba = [0, 0, 0, 0]

/** Copies `canvas` now. Call it in the task that drew the frame. */
export function snapshotDevice(canvas: HTMLCanvasElement): DeviceFrame {
  if (!readbackContext) throw new Error('A 2D context is needed to read the canvas back')
  const { width, height } = canvas
  readback.width = width
  readback.height = height
  readbackContext.clearRect(0, 0, width, height)
  readbackContext.drawImage(canvas, 0, 0)
  const data = readbackContext.getImageData(0, 0, width, height).data
  const rect = canvas.getBoundingClientRect()
  const ratio = width / Math.max(1, rect.width)
  const originX = Math.round(rect.left * ratio)
  const originY = Math.round(rect.top * ratio)
  const at = (deviceX: number, deviceY: number): Rgba => {
    const x = deviceX - originX
    const y = deviceY - originY
    if (x < 0 || y < 0 || x >= width || y >= height) return OUTSIDE
    const index = (y * width + x) * 4
    return [data[index] ?? 0, data[index + 1] ?? 0, data[index + 2] ?? 0, data[index + 3] ?? 0]
  }
  return { ratio, originX, originY, at, atClient: (clientX, clientY) => at(Math.floor(clientX * ratio), Math.floor(clientY * ratio)) }
}

interface Renders {
  render(...args: never[]): void
}

const afterRenders = new WeakMap<Renders, Set<() => void>>()

function afterEachRender(renderer: Renders, after: () => void): () => void {
  let callbacks = afterRenders.get(renderer)
  if (!callbacks) {
    const registered = new Set<() => void>()
    callbacks = registered
    afterRenders.set(renderer, registered)
    const original = renderer.render
    renderer.render = (...args: never[]) => {
      original.apply(renderer, args)
      for (const callback of registered) callback()
    }
  }
  const registered = callbacks
  registered.add(after)
  return () => void registered.delete(after)
}

// Frames the reader asks for before it gives up: a demand canvas draws the
// frame an invalidate asks for on the next animation frame.
const RENDER_ATTEMPTS = 60

/** Asks a demand canvas for a frame and copies it when `renderer.render` returns; null if none drew. */
export async function drawAndSnapshotRoot(
  renderer: Renders & { readonly domElement: HTMLCanvasElement },
  invalidate: () => void,
): Promise<DeviceFrame | null> {
  let frame: DeviceFrame | null = null
  const leave = afterEachRender(renderer, () => {
    frame ??= snapshotDevice(renderer.domElement)
  })
  try {
    for (let attempt = 0; attempt < RENDER_ATTEMPTS && frame === null; attempt++) {
      invalidate()
      await nextFrame()
    }
  } finally {
    leave()
  }
  return frame
}

// Steps a reader tries before it gives up: a canvas holding two frames drains
// within a few display frames on any GPU the gates run on (decisions.md #116).
const STEP_ATTEMPTS = 30

/** Draws one frame of the manual `/gpu` canvas `canvasId`; false if it never drew. */
export async function stepGpu(canvasId: string): Promise<boolean> {
  for (let attempt = 0; attempt < STEP_ATTEMPTS; attempt++) {
    if (stepGpuFrame(canvasId).stepped) return true
    await nextFrame()
  }
  return false
}

/** Draws one frame of the manual `/gpu` canvas `canvasId` and copies it; null if it never drew. */
export async function drawAndSnapshotGpu(canvasId: string, canvas: HTMLCanvasElement): Promise<DeviceFrame | null> {
  for (let attempt = 0; attempt < STEP_ATTEMPTS; attempt++) {
    if (stepGpuFrame(canvasId).stepped) return snapshotDevice(canvas)
    await nextFrame()
  }
  return null
}

/** Counts `renderer.render` calls until stopped, without reading any pixels. */
export interface RenderCounter {
  count(): number
  stop(): void
}

export function countRenders(renderer: Renders): RenderCounter {
  let renders = 0
  const stop = afterEachRender(renderer, () => { renders += 1 })
  return { count: () => renders, stop }
}
