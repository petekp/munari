// Element placement — whether a canvas can draw an element's copy exactly
// where the page draws the element, frame after frame.
//
// The law: a canvas places the copy from the element's client rect, read in
// the frame it draws. That holds only while three things hold. The element
// and the canvas scroll together: each is moved by the same scroll
// containers and the same fixed or sticky boxes. The element's transforms,
// its own and its ancestors', are axis-aligned with positive scale, the only
// transforms a client rect describes. And no ancestor the canvas does not
// share changes how the element looks, by opacity, a filter, a blend, a
// mask or a clip that cuts its box, because the copy is drawn without them.
//
// The fault: a canvas fixed over a page draws a copy of an element in a
// scroller it does not move with 66 px behind it on a fast fling, because
// the compositor scrolls the page before the frame reads the rect
// (platform.md #86). A rotated element's client rect is its bounding box,
// so a copy placed from it draws at the wrong size.
//
// Ownership: the /gpu ElementSurface asks this before each copy it builds
// and reports the answer as its status (decisions.md #124).

import type { SurfaceRefusalCode } from './surface/surfaceStatus'

export type ElementPlacementRefusal = Extract<SurfaceRefusalCode, 'placement-scroll' | 'placement-transform' | 'placement-effect'>

/** Why `canvas` cannot draw `element` where the page draws it; null when it can. */
export function elementPlacementRefusal(element: Element, canvas: Element): ElementPlacementRefusal | null {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (!axisAligned(getComputedStyle(node))) return 'placement-transform'
  }
  const moving = movers(element)
  const canvasMoving = movers(canvas)
  if (moving.length !== canvasMoving.length || moving.some((node, i) => node !== canvasMoving[i])) return 'placement-scroll'
  if ((getComputedStyle(element).mixBlendMode || 'normal') !== 'normal') return 'placement-effect'
  const box = element.getBoundingClientRect()
  for (let node = element.parentElement; node && !node.contains(canvas); node = node.parentElement) {
    const style = getComputedStyle(node)
    if (changesPaint(style) || cuts(node, style, box)) return 'placement-effect'
  }
  return null
}

// ── transforms ─────────────────────────────────────────────

/** Whether a node's transform keeps axes and has positive scale: what a client rect can describe. */
function axisAligned(style: CSSStyleDeclaration): boolean {
  if (!matrixAxisAligned(style.transform || 'none')) return false
  const rotate = style.rotate || 'none'
  if (rotate !== 'none' && !/^(0deg|0turn|0rad|0)$/.test(rotate.trim().split(/\s+/).pop() ?? '')) return false
  const scale = style.scale || 'none'
  return scale === 'none' || scale.trim().split(/\s+/).every(part => Number.parseFloat(part) > 0)
}

/** A computed `transform`, which is always `none`, `matrix()` or `matrix3d()`. */
function matrixAxisAligned(transform: string): boolean {
  if (transform === 'none') return true
  const values = /^matrix(3d)?\(([^)]*)\)$/.exec(transform.trim())
  if (!values) return false
  const m = (values[2] ?? '').split(',').map(Number)
  if (!values[1]) return m.length === 6 && m[1] === 0 && m[2] === 0 && (m[0] ?? 0) > 0 && (m[3] ?? 0) > 0
  // Column-major 4x4: a 2D scale and translation, and z kept apart from x and y.
  const flat = [1, 2, 3, 4, 6, 7, 8, 9, 11].every(i => m[i] === 0)
  return m.length === 16 && flat && (m[0] ?? 0) > 0 && (m[5] ?? 0) > 0 && m[15] === 1
}

// ── scrolling ──────────────────────────────────────────────

/**
 * What moves a node on screen when something scrolls, nearest first: the
 * scroll containers and the fixed and sticky boxes on its containing-block
 * chain, then the viewport unless a fixed box takes it out of the page.
 */
function movers(node: Element): readonly Element[] {
  const chain: Element[] = []
  let position = getComputedStyle(node).position
  if (position === 'fixed' || position === 'sticky') chain.push(node)
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent)
    const holdsFixed = holdsFixedBoxes(style)
    if (position === 'fixed' && !holdsFixed) continue
    if (position === 'absolute' && !positioned(style.position) && !holdsFixed) continue
    if (scrolls(style) || style.position === 'fixed' || style.position === 'sticky') chain.push(parent)
    position = style.position
  }
  if (position !== 'fixed') chain.push(node.ownerDocument.documentElement)
  return chain
}

const positioned = (position: string) => ['relative', 'absolute', 'fixed', 'sticky'].includes(position)

const scrolls = (style: CSSStyleDeclaration) =>
  ['auto', 'scroll'].includes(style.overflowX) || ['auto', 'scroll'].includes(style.overflowY)

/** Whether a box is the containing block of its fixed descendants (CSS Transforms 1, Filter Effects 1, Containment 2). */
function holdsFixedBoxes(style: CSSStyleDeclaration): boolean {
  const set = (value: string | undefined) => Boolean(value) && value !== 'none'
  const contain = style.contain || ''
  const willChange = style.willChange || ''
  return set(style.transform) || set(style.perspective) || set(style.filter) ||
    set(style.backdropFilter) || set(style.translate) || set(style.rotate) || set(style.scale) ||
    /paint|layout|strict|content/.test(contain) || /transform|perspective|filter/.test(willChange)
}

// ── paint ──────────────────────────────────────────────────

/** Whether a box changes how its content looks: the copy is drawn without it. */
function changesPaint(style: CSSStyleDeclaration): boolean {
  const set = (value: string | undefined) => Boolean(value) && value !== 'none'
  return Number.parseFloat(style.opacity || '1') < 1 || set(style.filter) || (style.mixBlendMode || 'normal') !== 'normal' ||
    set(style.maskImage) || set(style.clipPath)
}

/** Whether a box that clips its content cuts into `box`. */
function cuts(node: Element, style: CSSStyleDeclaration, box: DOMRectReadOnly): boolean {
  const clips = ['hidden', 'clip'].includes(style.overflowX) || ['hidden', 'clip'].includes(style.overflowY) ||
    /paint|strict|content/.test(style.contain || '')
  if (!clips) return false
  const rect = node.getBoundingClientRect()
  const left = rect.left + node.clientLeft
  const top = rect.top + node.clientTop
  return box.left < left || box.top < top || box.right > left + node.clientWidth || box.bottom > top + node.clientHeight
}
