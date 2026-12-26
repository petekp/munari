// Selection boxes — where a browser fills behind selected text, line by line.
//
// The law: the boxes are those of the browser that shows the page. Measured
// 2026-12-22, headless, 16 px Arial at line-heights of 14, 24 and 32 px, DPR 1
// and 2:
//
// - Chrome 159 fills the line box, or the font box where that is taller, and
//   adds a space's width where the selection goes on past the line.
// - Firefox 151 fills each run's font box, and the space a wrapped line hides
//   at its end.
// - WebKit 26.5 fills from the end of the line above to the bottom of the
//   line's tallest font box, and out to the block's edge where the selection
//   goes on. Its range rects are whole px, so an edge inside a word can sit
//   1 px out.
//
// Ownership: this module works out boxes from rects it is given.
// textSelection.ts reads the rects and the colours from the page.

import { roundDevicePx } from '../mapping/devicePx'
import type { Box, TextLine } from './fieldText'

export interface SelectionBox extends Box {
  readonly color: string
}

export interface Run {
  readonly box: Box
  /** Null for a box in the line that holds no text of the block's own, such as an inline-block. */
  readonly color: string | null
  /** A line of the run's own text. */
  readonly line: TextLine
  /** The run ends in a space that wrapping hid. */
  readonly hidesSpace: boolean
  /** The run ends in a selected line break. */
  readonly breaks: boolean
}

export interface Line {
  readonly runs: Run[]
  /** The selection goes on past this line. */
  goesOn: boolean
}

export type SelectionShape = 'line-box' | 'font-box' | 'filled'

export function shapeOf(view: Window & typeof globalThis): SelectionShape {
  if (view.CSS.supports('-moz-orient', 'inline')) return 'font-box'
  return view.CSS.supports('font', '-apple-system-body') ? 'filled' : 'line-box'
}

export const NO_TEXT: TextLine = { height: 0, inset: 0, space: 0 }

export const right = (box: Box) => box.x + box.width
export const bottom = (box: Box) => box.y + box.height
const middle = (box: Box) => box.y + box.height / 2

export const besideOnLine = (line: Box, box: Box) => {
  const level = (middle(box) > line.y && middle(box) < bottom(line)) || (middle(line) > box.y && middle(line) < bottom(box))
  return level && (box.x >= right(line) - 1 || right(box) <= line.x + 1)
}

/** Runs in document order, split where the text starts a new line. */
export function linesOf(runs: readonly Run[]): Line[] {
  const lines: Line[] = []
  for (const run of runs) {
    const line = lines.at(-1)
    const before = line?.runs.at(-1)
    if (line && before && besideOnLine(before.box, run.box)) line.runs.push(run)
    else {
      if (line) line.goesOn = true
      lines.push({ runs: [run], goesOn: false })
    }
  }
  return lines
}

type Extent = readonly [top: number, bottom: number]

/** How far up and down one run makes the browser fill its line. */
export function extentOf(shape: SelectionShape, { box, line }: Pick<Run, 'box' | 'line'>): Extent {
  if (shape !== 'line-box' || line.height < box.height) return [box.y, bottom(box)]
  return [box.y - line.inset, box.y - line.inset + line.height]
}

export const joined = (extents: readonly Extent[]): Extent =>
  [Math.min(...extents.map(([top]) => top)), Math.max(...extents.map(([, end]) => end))]

interface BlockLayout {
  readonly shape: SelectionShape
  /** Where the block's text may start and end. */
  readonly edges: readonly [left: number, right: number]
  readonly rtl: boolean
  /** The extent of the whole line, unselected text included. */
  readonly lineExtent: (line: Line) => Extent
}

/** The boxes the browser fills for the selected `lines` of one block. */
export function filledBoxes(lines: readonly Line[], { shape, edges, rtl, lineExtent }: BlockLayout): SelectionBox[] {
  const boxes: SelectionBox[] = []
  const fill = (left: number, end: number, [top, base]: Extent, color: string | null) => {
    if (end > left && color !== null) boxes.push({ x: left, y: top, width: end - left, height: base - top, color })
  }
  let above: number | null = null
  for (const line of lines) {
    const [first, last] = [line.runs.find(({ color }) => color !== null), line.runs.at(-1)]
    if (!first || !last) continue
    const extent = lineExtent(line)
    const filled: Extent = shape === 'filled' ? [above ?? extent[0], extent[1]] : extent
    for (const run of line.runs) fill(run.box.x, right(run.box), shape === 'font-box' ? extentOf(shape, run) : filled, run.color)
    if (shape === 'filled') {
      const [left, end] = [Math.min(...line.runs.map(({ box }) => box.x)), Math.max(...line.runs.map(({ box }) => right(box)))]
      const [comesIn, goesOut] = rtl ? [line.goesOn, above !== null] : [above !== null, line.goesOn]
      if (comesIn) fill(edges[0], left, filled, first.color)
      if (goesOut) fill(end, edges[1], filled, last.color)
      above = filled[1]
    } else if (shape === 'line-box' ? line.goesOn || last.breaks : last.hidesSpace) {
      // Text of both directions leaves the last run anywhere on the line. A
      // line that ends in a box with no text of its own gets no space.
      const outer = line.runs.reduce((far, run) => ((rtl ? run.box.x < far.box.x : right(run.box) > right(far.box)) ? run : far))
      const start = rtl ? outer.box.x - outer.line.space : right(outer.box)
      fill(start, start + outer.line.space, shape === 'font-box' ? extentOf(shape, outer) : filled, outer.color)
    }
  }
  return boxes
}

/** Rounds each edge to the device px the browser paints it on. */
export function onDevicePixels({ x, y, width, height }: Box, ratio: number): Box {
  const snap = (value: number) => roundDevicePx(value * ratio) / ratio
  return { x: snap(x), y: snap(y), width: snap(x + width) - snap(x), height: snap(y + height) - snap(y) }
}

/**
 * WebKit paints an opaque highlight see-through, in the colour that looks the
 * same over white (Color::blendWithWhite).
 */
export function seeThrough(color: string): string {
  const channels = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color)?.slice(1).map(Number)
  if (!channels) return color
  const at = (alpha: number) => channels.map((channel) => (channel - 255 * (1 - alpha)) / alpha)
  const alpha = [0.6, 0.6667, 0.7333].find((value) => at(value).every((channel) => channel >= 0)) ?? 0.8
  return `rgba(${at(alpha).map((channel) => Math.max(0, Math.trunc(channel))).join(', ')}, ${alpha})`
}

interface RunStyle {
  readonly color: string
  readonly line: TextLine
  readonly keepsSpaces: boolean
}

export function runsOf(rects: readonly DOMRect[], breaks: boolean, place: (rect: DOMRect) => Box, { color, line, keepsSpaces }: RunStyle): Run[] {
  const boxes = rects.map(place)
  return boxes.map((box, index) => {
    const next = boxes[index + 1]
    const hidesSpace = !keepsSpaces && next !== undefined && !besideOnLine(box, next)
    return { box, color, line, hidesSpace, breaks: breaks && next === undefined }
  })
}
