// Bent points — where every vertex of a sample's mesh stands, worked out before
// the frame that shows it.
//
// The law: no frame waits for a shape. The points are worked out in one slice
// of a few milliseconds per frame, and no two samples get theirs in the same
// frame, because the library then builds and bends the sample's mesh. Until
// then the page shows the sample's flat color, and after a resize the last
// points, stretched to the new box.
//
// The fault, 2026-12-26: each sample was bent inside its first frame. The 20
// shapes hold 390,000 points and took 64 ms together, 22 ms of it the crumpled
// foil (Node on an M4 Max). 2026-12-27: slices of 4 ms ran back to back inside
// one frame. With the library's mesh work they took up to 18.5 ms of it on an M2.
//
// Ownership: materialsCuts.ts picks the shapes, and this module says when they
// are worked out. materialsSample.tsx gives the points to the Surface.

import type { SurfaceDeformPoint } from '@petepetrash/munari/gpu'
import type { SampleShape } from './materialsMeshLaw'

export interface Bend {
  readonly shape: SampleShape
  readonly width: number
  readonly height: number
  /** x, y and z of each vertex in px, row by row from the top left. */
  readonly points: Float32Array
}

// The library takes up to 7.0 ms of a loading frame for its meshes (headless Chrome on an M2, 24 loads, 2026-12-27).
// Together they stay near 10.
const SLICE_MS = 3

/** Works out a bend row by row. Each call runs until `deadline` and answers with the bend once it is whole. */
function startBend(shape: SampleShape, width: number, height: number): (deadline: number) => Bend | null {
  const across = [0, ...shape.segments[0], 1]
  const down = [0, ...shape.segments[1], 1]
  const points = new Float32Array(across.length * down.length * 3)
  let row = 0
  return (deadline) => {
    while (row < down.length) {
      const y = (down[row] ?? 0) * height
      across.forEach((share, column) => {
        const { x, y: toY, z = 0 } = shape.place(share * width, y, width, height)
        points.set([x, toY, z], (row * across.length + column) * 3)
      })
      row += 1
      if (row < down.length && performance.now() >= deadline) return null
    }
    return { shape, width, height, points }
  }
}

/** Places a mesh on a bend's points, stretched when its box has changed since. */
export function placeOn({ points, width, height }: Bend, toWidth: number, toHeight: number) {
  const byX = toWidth / width
  const byY = toHeight / height
  const byZ = Math.min(toWidth, toHeight) / Math.min(width, height)
  return (_x: number, _y: number, index: number): SurfaceDeformPoint => ({
    x: (points[index * 3] ?? 0) * byX,
    y: (points[index * 3 + 1] ?? 0) * byY,
    z: (points[index * 3 + 2] ?? 0) * byZ,
  })
}

// ── the queue ────────────────────────────────────────────────────────────

interface Job {
  readonly run: (deadline: number) => Bend | null
  readonly deliver: (bend: Bend) => void
}

const waiting = new Set<Job>()
const whole = new Map<Job, Bend>()
let isWorking = false
let isDelivering = false

const nextFrame = () => new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()) })

async function nextSlice(): Promise<number> {
  await nextFrame()
  return performance.now() + SLICE_MS
}

async function work(): Promise<void> {
  if (isWorking) return
  isWorking = true
  let deadline = await nextSlice()
  // A set's loop also visits what joins it meanwhile, and skips what leaves.
  for (const job of waiting) {
    let bend = job.run(deadline)
    while (!bend && waiting.has(job)) {
      deadline = await nextSlice()
      bend = job.run(deadline)
    }
    if (bend && waiting.delete(job)) {
      whole.set(job, bend)
      void deliver()
    }
  }
  isWorking = false
}

async function deliver(): Promise<void> {
  if (isDelivering) return
  isDelivering = true
  for (const [job, bend] of whole) {
    await nextFrame()
    if (whole.delete(job)) job.deliver(bend)
  }
  isDelivering = false
}

/** Works out a shape for a box, in turn, and delivers it in a frame no other sample gets. The answer cancels it. */
export function bendAhead(shape: SampleShape, width: number, height: number, onBend: (bend: Bend) => void): () => void {
  const job: Job = { run: startBend(shape, width, height), deliver: onBend }
  waiting.add(job)
  void work()
  return () => {
    waiting.delete(job)
    whole.delete(job)
  }
}
