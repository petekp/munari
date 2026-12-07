// Selection edge — the device pixels where a selection's highlight starts and
// ends on each line, the only pixels where gate:handoff-fidelity accepts a
// delta of up to SELECTION_EDGE_LEVELS per channel (decisions.md #98).
//
// The law: a selected line's edge columns are the device column its first
// selected box's left edge falls in and the one its last box's right edge
// falls in, over the rows of the line's boxes. The boxes are the document
// selection's Range client rects, measured in the page from its own geometry,
// never from where the frames differ, so a wrong edge cannot widen its own
// exception. Boxes whose vertical centres fall inside each other's height are
// one line, so a line of several inline fragments keeps only its outer edges.
//
// The fault it exists for: on the /gpu lifting copy, every native DPR 1
// selection lift on the fixture differed from Chrome's native selection by
// 3 levels on 2 px, in the column holding the selection's first edge, inside
// the font box (column 87 for an edge at 87.375 px; gate:handoff-fidelity on
// an Apple M2, Chrome 159, 2026-12-07). Native and the copy both repaint
// those pixels, by 73 to 177 levels against the page without a selection,
// and land 3 or 4 apart (probe:selection-copy).
//
// holdMarker.ts measures the boxes in the page; compareFrames.mjs and
// probe:selection-copy apply the exception. selectionEdgeMask runs in the
// page: it is serialized and reads no module scope.

import type { PixelArea } from './cornerRamp.ts'
import type { HoldRect } from './holdMarker.ts'

// The most levels native and the copy landed apart on a selection's edge
// column: 3 in the gate and 3 or 4 in probe:selection-copy (#98).
export const SELECTION_EDGE_LEVELS = 4

/** One byte per pixel of `area`, row by row: 1 on the first and last selected device column of each selected line. */
export function selectionEdgeMask(boxes: readonly HoldRect[], area: PixelArea, scaleX: number, scaleY: number): Uint8Array {
  const mask = new Uint8Array(area.width * area.height)
  const lines: { left: number; top: number; right: number; bottom: number }[] = []
  const centre = (box: HoldRect) => (box.top + box.bottom) / 2
  for (const box of boxes) {
    const line = lines.find((other) => (centre(box) > other.top && centre(box) < other.bottom) || (centre(other) > box.top && centre(other) < box.bottom))
    if (!line) {
      lines.push({ ...box })
      continue
    }
    line.left = Math.min(line.left, box.left)
    line.top = Math.min(line.top, box.top)
    line.right = Math.max(line.right, box.right)
    line.bottom = Math.max(line.bottom, box.bottom)
  }
  for (const line of lines) {
    const columns = [Math.floor(line.left * scaleX), Math.ceil(line.right * scaleX) - 1]
    const y0 = Math.max(area.top, Math.floor(line.top * scaleY))
    const y1 = Math.min(area.top + area.height, Math.ceil(line.bottom * scaleY))
    for (const x of columns) {
      if (x < area.left || x >= area.left + area.width) continue
      for (let y = y0; y < y1; y++) mask[(y - area.top) * area.width + (x - area.left)] = 1
    }
  }
  return mask
}
