// Mesh work — the time one frame spends building planes, bending them, and
// finding their directions (planeNormals.ts).
//
// The law: all canvases of a page share one allowance per frame. Builds and
// bends cannot stop halfway, so they run and count against it. The directions
// of a plane that is still lifting get what is left, in slices, because the
// page shows the Surface until they are whole. Time over the allowance counts
// against the next frame, up to one allowance, so a page that spends more on
// every frame does not fall further and further behind. The slices always have
// 1 ms of their own, so a Surface in the scene that bends on every frame
// cannot hold back the lifts beside it.
//
// The frame is the browser's, read from `document.timeline`. Each canvas reads
// its own clock, so their times differ inside one frame. Chrome's DevTools can
// stop that timeline while frames go on, so a frame also ends after 100 ms.
//
// The fault, 2026-12-27: the materials page found a plane's directions in the
// frame that first drew it, and every load held a frame of 8.4 to 17.7 ms of mesh
// work on an M2.
//
// Ownership: this module owns the allowance and which late lift may finish.
// surfaceSlots.ts times builds, surfaceTick.ts bends, planeNormals.ts directions.

// A build that follows a frame's slices adds up to 3.5 ms for three planes, and
// the two together have to stay under 8 ms, half a frame at 60 Hz.
const FRAME_ALLOWANCE_MS = 4
// At 60 Hz this finishes a plane that takes 14.7 ms, the slowest measured on
// an M2, in 15 frames, half of the 500 ms a lift waits for its directions.
const SLICES_AT_LEAST_MS = 1
// Longer than any frame above 10 fps, so it ends a frame early only on a page that is already slower. Without it, one late
// lift on a stopped timeline would keep every later one on the page for good.
const FRAME_ENDS_AFTER_MS = 100

interface Frame {
  at: CSSNumberish | null
  startedMs: number
  spentMs: number
  /** The part of `spentMs` that went to work that can stop. */
  slicedMs: number
  lateLift: boolean
}

const frame: Frame = { at: null, startedMs: 0, spentMs: 0, slicedMs: 0, lateLift: false }

function currentFrame(): Frame {
  const at = document.timeline.currentTime
  const nowMs = performance.now()
  if (at !== frame.at || nowMs - frame.startedMs >= FRAME_ENDS_AFTER_MS) {
    frame.at = at
    frame.startedMs = nowMs
    frame.spentMs = Math.min(Math.max(frame.spentMs - FRAME_ALLOWANCE_MS, 0), FRAME_ALLOWANCE_MS)
    frame.slicedMs = 0
    frame.lateLift = false
  }
  return frame
}

/** Runs `work` to its end and counts its time against the frame. */
export function timeMeshWork<T>(work: () => T): T {
  const current = currentFrame()
  const start = performance.now()
  try {
    return work()
  } finally {
    current.spentMs += performance.now() - start
  }
}

/** Runs `step` until it answers true or this frame's time for slices is spent, and at least once. */
export function sliceMeshWork(step: () => boolean): void {
  const current = currentFrame()
  const [spentBefore, slicedBefore, start] = [current.spentMs, current.slicedMs, performance.now()]
  let done = false
  while (!done) {
    done = step()
    const tookMs = performance.now() - start
    current.spentMs = spentBefore + tookMs
    current.slicedMs = slicedBefore + tookMs
    if (current.spentMs >= FRAME_ALLOWANCE_MS && current.slicedMs >= SLICES_AT_LEAST_MS) return
  }
}

/** True for the first caller in a frame: a lift that waited too long finishes its directions in one go, one per frame. */
export function takeLateLift(): boolean {
  const current = currentFrame()
  if (current.lateLift) return false
  current.lateLift = true
  return true
}
