// Floating setting placement — the grab point is the center of the icon.
// A pin needs room for the full panel even when search is showing one row.
// Otherwise clearing a search can put two interactive controls in one place.

import { clamp, type SheetLayout } from './quickSettingsMotion'

export interface Point {
  x: number
  y: number
}

export function distanceToSheet({ x, y }: Point, layout: SheetLayout, height: number) {
  const { left, top, sheetWidth } = layout
  return Math.max(left - x, x - left - sheetWidth, top - y, y - top - height)
}

export function pinDestination(point: Point, width: number, layout: SheetLayout): Point {
  const { left, top, fullHeight, pinHeight, resetSpace, sheetWidth } = layout
  const radius = pinHeight / 2
  const margin = 8
  const gap = 20
  const minX = radius + margin
  const maxX = Math.max(minX, layout.width - width + radius - margin)
  const minY = radius + margin
  const maxY = Math.max(minY, layout.height - resetSpace - radius)
  const x = clamp(point.x, minX, maxX)
  const y = clamp(point.y, minY, maxY)
  const below = top + fullHeight + gap + radius
  const above = top - gap - radius
  const right = left + sheetWidth + gap + radius
  const before = left - gap - width + radius
  if (layout.landscape) return { x: Math.min(maxX, Math.max(x, right)), y }
  const places = [{ x, y: clamp(Math.max(y, below), minY, maxY) }]
  if (above >= minY) places.push({ x, y: Math.min(y, above) })
  if (right <= maxX) places.push({ x: Math.max(x, right), y })
  if (before >= minX) places.push({ x: Math.min(x, before), y })
  const distance = (p: Point) => Math.hypot(p.x - point.x, p.y - point.y)
  return places.reduce((a, b) => distance(a) < distance(b) ? a : b)
}

export function smooth(low: number, high: number, value: number) {
  const t = clamp((value - low) / (high - low))
  return t * t * (3 - 2 * t)
}
