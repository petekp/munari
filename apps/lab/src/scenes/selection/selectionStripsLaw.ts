// Selection strips — the rectangles the bead is built from, one per line of
// selected text, in the prose's own CSS pixels.
//
// The law: every selected glyph sits under a strip, and no strip covers
// a glyph that is not selected. A strip per line keeps the bead's ragged
// edge where the text's edge is. Past the shader's slot count, neighbouring
// lines are joined, cheapest first, but only lines strictly inside the
// selection: each of those is selected from its start to its end, so their
// union adds only blank space. The first and last lines can hold unselected
// words beside the selected ones and are never joined.
//
// The fault, 2026-12-15: the scene drew the first 8 of
// `range.getClientRects()`, which also returns the border box of every
// element the range holds whole. A drag from the heading into the second
// paragraph gave 8 rects for 6 lines, one of them the first paragraph's
// whole box, so the glass became one slab. A triple-click on the second
// paragraph selected 270 characters and drew no glass at all, because its
// range reached outside the prose, while the page's highlight stayed
// transparent (headless Chrome on the M2).

export interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/**
 * Joins the touching fragments of each line into one box and orders the
 * boxes top to bottom. Two fragments share a line when they overlap
 * vertically by at least half the shorter one's height; fragments of one
 * line that do not touch, as in mixed-direction text, stay apart so the
 * unselected words between them stay uncovered.
 */
export function selectionLines(fragments: readonly Box[]): Box[] {
  let lines: Box[] = []
  for (const fragment of fragments) {
    // A fragment can bridge two pieces of a line that did not touch before it.
    const joined = lines.filter((line) => shareLine(line, fragment))
    lines = lines.filter((line) => !joined.includes(line))
    lines.push(joined.reduce(union, fragment))
  }
  return lines.sort((a, b) => a.top - b.top || a.left - b.left)
}

/**
 * Reduces `lines`, ordered top to bottom, to at most `budget` boxes by
 * joining neighbouring lines between the first and the last, each time the
 * pair whose union adds the least area. A budget under 3 still keeps the
 * first and last lines and one box between them.
 */
export function fitLineBudget(lines: readonly Box[], budget: number): Box[] {
  const out = [...lines]
  while (out.length > Math.max(budget, 3)) {
    let best = 1
    let bestCost = Infinity
    for (let i = 1; i + 2 < out.length; i++) {
      const a = out[i]
      const b = out[i + 1]
      if (!a || !b) continue
      const cost = area(union(a, b)) - area(a) - area(b)
      if (cost < bestCost) {
        bestCost = cost
        best = i
      }
    }
    const a = out[best]
    const b = out[best + 1]
    if (!a || !b) break
    out.splice(best, 2, union(a, b))
  }
  return out
}

/**
 * The strip drawn for each box, in the same order: the box grown by `pad` on
 * every side, but by no more than half the gap to a box beside it, above it
 * or below it, so neighbouring strips meet rather than overlap.
 */
export function stripsFor(lines: readonly Box[], pad: number): Box[] {
  return lines.map((line) => {
    let above = pad
    let below = pad
    let before = pad
    let after = pad
    for (const other of lines) {
      if (other === line) continue
      if (sameRow(line, other)) {
        if (right(other) <= line.left) before = Math.min(before, (line.left - right(other)) / 2)
        else if (right(line) <= other.left) after = Math.min(after, (other.left - right(line)) / 2)
      } else if (Math.min(right(line), right(other)) - Math.max(line.left, other.left) > -2 * pad) {
        if (bottom(other) <= line.top) above = Math.min(above, (line.top - bottom(other)) / 2)
        else if (bottom(line) <= other.top) below = Math.min(below, (other.top - bottom(line)) / 2)
      }
    }
    return { left: line.left - before, top: line.top - above, width: line.width + before + after, height: line.height + above + below }
  })
}

function right(box: Box): number {
  return box.left + box.width
}

function bottom(box: Box): number {
  return box.top + box.height
}

function sameRow(a: Box, b: Box): boolean {
  return Math.min(bottom(a), bottom(b)) - Math.max(a.top, b.top) >= Math.min(a.height, b.height) / 2
}

// Fragments of one run of text meet at a shared edge; sub-pixel layout can
// leave them this far apart.
const TOUCH_PX = 1

function shareLine(a: Box, b: Box): boolean {
  const gap = Math.max(a.left, b.left) - Math.min(right(a), right(b))
  return sameRow(a, b) && gap <= TOUCH_PX
}

function union(a: Box, b: Box): Box {
  const left = Math.min(a.left, b.left)
  const top = Math.min(a.top, b.top)
  return { left, top, width: Math.max(right(a), right(b)) - left, height: Math.max(bottom(a), bottom(b)) - top }
}

const area = (box: Box) => box.width * box.height
