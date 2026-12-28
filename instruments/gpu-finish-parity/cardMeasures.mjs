// Card measures — how far one drawing of a card is from another, over a box in CSS px.
//
// A highlight a few pixels wide barely moves a whole card's mean, so the check
// measures a second box around the key's reflection and reads its peak and size.

import { luma } from './sparkle/measure.mjs'

/** CSS px left out along a card's outline, where the renderers place their edge pixels differently. */
const OUTLINE = 2

function pixelsOf(image, box, scale) {
  const x0 = Math.round((box.left + OUTLINE) * scale)
  const y0 = Math.round((box.top + OUTLINE) * scale)
  const x1 = Math.round((box.left + box.width - OUTLINE) * scale)
  const y1 = Math.round((box.top + box.height - OUTLINE) * scale)
  if (x0 < 0 || y0 < 0 || x1 > image.width || y1 > image.height || x1 <= x0 || y1 <= y0) throw new Error('The box leaves the image: ' + JSON.stringify(box))
  const at = []
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) at.push([x, y])
  return at
}

function lightOf(image, at) {
  const lights = at.map(([x, y]) => luma(image, x, y))
  const sorted = lights.toSorted((a, b) => a - b)
  const [median, peak] = [sorted[sorted.length >> 1], sorted.at(-1)]
  return {
    mean: lights.reduce((sum, light) => sum + light, 0) / lights.length,
    peak,
    /** The share of the box brighter than halfway from its median to its peak. */
    brightShare: lights.filter((light) => light > (median + peak) / 2).length / lights.length,
  }
}

/** The gap between two screenshots taken at `scale` device px a CSS px, in levels of 255. */
export function compareCards(a, b, box, scale) {
  if (a.width !== b.width || a.height !== b.height) throw new Error('The screenshots differ in size')
  const at = pixelsOf(a, box, scale)
  const gaps = at
    .map(([x, y]) => {
      const i = (y * a.width + x) * 4
      return (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2])) / 3
    })
    .toSorted((p, q) => p - q)
  return {
    mean: gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length,
    p95: gaps[Math.round(0.95 * (gaps.length - 1))],
    max: gaps.at(-1),
    first: lightOf(a, at),
    second: lightOf(b, at),
  }
}
