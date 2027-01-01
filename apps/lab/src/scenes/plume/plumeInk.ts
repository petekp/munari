// Plume ink — how far each letter's ink reaches around its place on the line.
//
// The law: a release copies only its own unit's ink. Lines of type overlap:
// a span is about 1.3em tall on lines 1.16em apart, so a box as tall as the
// span also holds the feet of the line above. The fault, in Chrome on
// 2026-12-29: "gyp" had already left, and the feet of its letters came back
// as the line under it left. Ownership: this module measures type.
// plumePoolLaw cuts the box.
import type { InkSpan } from './plumePoolLaw'

interface MeasuredInk extends InkSpan {
  /** The font's own line, ascent and descent together. */
  readonly line: number
}

// A browser rounds a font's ascent to a whole px, and an edge's antialiasing
// takes one more.
const INK_MARGIN = 2
// Letters measured in one font before the memory starts again.
const MEMORY_LIMIT = 512

/**
 * The type's font for a canvas. The computed `font` shorthand is empty when
 * the page sets a property the shorthand can't hold.
 */
export function inkFont(style: CSSStyleDeclaration): string {
  return `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
}

/**
 * Measures units in `font`, a CSS font shorthand, and remembers each until
 * `edition` changes: a font that loads late keeps its name.
 */
export function createInkMeasure() {
  const context = document.createElement('canvas').getContext('2d')
  const spans = new Map<string, MeasuredInk>()
  let measured = ''
  /** The unit's ink from its span's top, or undefined for a span that wraps. */
  return (text: string, font: string, edition: string, spanHeight: number): InkSpan | undefined => {
    if (!context) return undefined
    const type = `${font} ${edition}`
    if (type !== measured || spans.size > MEMORY_LIMIT) {
      spans.clear()
      context.font = font
      measured = type
    }
    const known = spans.get(text)
    const metrics = known ? null : context.measureText(text)
    const span = known ?? (metrics && {
      top: metrics.fontBoundingBoxAscent - metrics.actualBoundingBoxAscent - INK_MARGIN,
      bottom: metrics.fontBoundingBoxAscent + metrics.actualBoundingBoxDescent + INK_MARGIN,
      left: -metrics.actualBoundingBoxLeft - INK_MARGIN,
      right: metrics.actualBoundingBoxRight + INK_MARGIN,
      line: metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent,
    })
    if (!span) return undefined
    spans.set(text, span)
    const wraps = spanHeight > span.line * 1.5
    return wraps ? undefined : span
  }
}
