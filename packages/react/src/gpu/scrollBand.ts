// Scroll band — the part of a windowed canvas that a frame draws while the page
// scrolls.
//
// The law: a canvas covers 320 px past each edge of the window (decisions.md
// #86), so that a scroll the browser shows before script runs never uncovers a
// blank. A frame drawn during a scroll needs less: some room behind, and as
// much ahead as the scroll can cover before the next frame shows. Such a frame
// clears the rest of the canvas, so another always follows it, and the first
// one that finds the canvas still draws all of it.
//
// The fault: on a phone the overscan is as large as the window. The lab's
// materials page at 390 by 664 px and device scale 3 spent 6.6 ms of GPU time
// on each scrolled frame, and 3.4 ms when only the window was drawn (M2,
// headless Chrome, 2026-12-29).
//
// Ownership: `gpuEngine.ts` measures the scroll, and draws all of the canvas
// while a Surface changes places with its page copy. `webgpu.ts` cuts its passes
// to the band.

import type { Box } from '../primitives/surface/canvasScroll'

/** Where the canvas's host stood in the window at the last draw, and when. */
export interface ScrollDraw {
  readonly at: number
  readonly left: number
  readonly top: number
}

// Room for a scroll that turns back, and for the browser's bars when they fold away.
const BEHIND_PX = 96
// A browser can show a scroll about two frames ahead of the script's last draw. Twice that leaves room for one late frame.
const AHEAD_FRAMES = 4
// Two draws further apart than this are not one scroll.
const SAME_SCROLL_MS = 100

function reach(start: number, end: number, size: number, moved: number): readonly [start: number, end: number] {
  const ahead = BEHIND_PX + AHEAD_FRAMES * Math.abs(moved)
  return [
    Math.max(0, start - (moved > 0 ? ahead : BEHIND_PX)),
    Math.min(size, end + (moved < 0 ? ahead : BEHIND_PX)),
  ]
}

/** The part of the canvas to draw, in its CSS px, or null for all of it. */
export function scrollBand(
  last: ScrollDraw | undefined,
  now: ScrollDraw,
  { shown, width, height }: { readonly shown: Box; readonly width: number; readonly height: number },
): Box | null {
  if (!last || now.at - last.at > SAME_SCROLL_MS) return null
  const movedX = now.left - last.left
  const movedY = now.top - last.top
  const isStill = movedX === 0 && movedY === 0
  const isOutsideWindow = shown.right <= shown.left || shown.bottom <= shown.top
  if (isStill || isOutsideWindow) return null
  const [left, right] = reach(shown.left, shown.right, width, movedX)
  const [top, bottom] = reach(shown.top, shown.bottom, height, movedY)
  const isWhole = left === 0 && top === 0 && right === width && bottom === height
  return isWhole ? null : { left, top, right, bottom }
}
