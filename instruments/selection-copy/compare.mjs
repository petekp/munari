// Selection-copy comparison — the pixel rules probe:selection-copy applies
// between native selection and the lifting copy.
//
// The law: any differing pixel fails, except a delta of up to
// SELECTION_EDGE_LEVELS on a selected line's first and last device column
// (decisions.md #98), and a pixel Chrome's own Custom Highlight painting
// clips (decisions.md #120), up to the bound measured on m2 on 2026-12-11.
// run.mjs takes the screenshots; this module only reads them.

import { SELECTION_EDGE_LEVELS } from '../handoff-fidelity/selectionEdge.ts'

// The most Chrome's highlight clip changed in one case on 2026-12-11: 1 px at
// DPR 1 and 2 px at DPR 2, by up to 16 levels (decisions.md #120).
const HIGHLIGHT_CLIP_PX_PER_DPR = 1
const HIGHLIGHT_CLIP_LEVELS = 16

export const pixelDelta = (a, b, i) => Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]))

const samePixel = (a, b, i) => pixelDelta(a, b, i) === 0

// A pixel Chrome's own Custom Highlight painting changes (decisions.md #120):
// native shows the unselected paint there, and the copy shows exactly what
// Chrome paints with a style-less highlight over the same range.
const chromeHighlightClip = (native, copy, clip, i) =>
  samePixel(native, clip.unselected, i) && !samePixel(clip.unselected, clip.highlighted, i) && samePixel(copy, clip.highlighted, i)

export function compare(a, b, edge, clip) {
  let count = 0
  let max = 0
  let excepted = 0
  let clipped = 0
  let clippedMax = 0
  const at = []
  for (let i = 0; i < a.data.length; i += 4) {
    const delta = pixelDelta(a, b, i)
    if (!delta) continue
    if (delta <= SELECTION_EDGE_LEVELS && edge[i / 4]) {
      excepted++
      continue
    }
    if (clip && chromeHighlightClip(a, b, clip, i)) {
      clipped++
      clippedMax = Math.max(clippedMax, delta)
      continue
    }
    count++
    max = Math.max(max, delta)
    if (at.length < 4) at.push([(i / 4) % a.width, Math.floor(i / 4 / a.width)])
  }
  return { count, max, excepted, clipped, clippedMax, at }
}

export const highlightClipTooWide = (diff, dpr) =>
  diff.clipped > HIGHLIGHT_CLIP_PX_PER_DPR * dpr || diff.clippedMax > HIGHLIGHT_CLIP_LEVELS
