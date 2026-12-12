// Page slot device grid — the page slot under translated ancestors stands on
// whole device pixels.
//
// The law: the page slot is its own compositor layer (`will-change:
// transform`, decisions.md #89), and the scene draws its capture on the
// device pixel grid (surfaceRasterAlignment.ts). So the slot carries a
// `translate` that moves the summed translation of its own transform and its
// ancestors' onto whole device pixels, and page and scene show the same
// pixels at a handoff (decisions.md #113).
//
// The fault, measured 2026-12-10 on m2 (Chrome 159, Metal): a Surface whose
// ancestor sat at translate(0.25px) differed by 11,214 px at 76 levels on
// each handoff at DPR 1, and its page text matched the unshifted text at no
// whole-pixel offset. With the offset, the shifted page's text matched the
// unshifted page's at 0 px under 0.25, 0.3, 0.5 and 0.75 px shifts on both
// entries at DPR 1 and 2. That compares page with page. Page against scene,
// a snapDOM copy under 0.3 px still differs on one glyph (decisions.md #113).
//
// A transform that rotates, scales or skews gets no offset: no translation
// puts that layer on the grid. The offset is read again when the style or
// class of the slot or an ancestor changes, when a CSS animation or
// transition starts on one, when one resizes, and on a change of display
// density. It is read on every frame only while an animation runs on a
// transformed element. Reading on every frame while any ancestor had a
// transform woke an otherwise idle /gpu page 60 times a second and cost about
// 17 ms of main thread per second for 12 Surfaces (probe:idle-render grid,
// m2, 2026-12-10). A page that writes an ancestor's style on every frame, as
// the lab's logo does on the page, wakes the hook on every frame: 360 reads a
// second for its six slots. Slots woken by one observer delivery or one
// animation frame read in one pass, which reads an ancestor they share once:
// that cut the reads from 35.9 to 26.9 ms of main thread a second, and task
// time by 11.9 ms a second (95% CI 5.0 to 18.8, 6 paired rounds;
// probe:idle-render logo, m2, 2026-12-12). Skipping the matrix parse under a
// turned ancestor and skipping the read the slot's own write wakes saved
// nothing measurable there. Missed until the next wake: a Web Animations animation
// started where none was running, and a transform that a pseudo-class or a
// stylesheet change sets without a transition.
//
// Ownership: each binding's page slot runs this hook, and `translate` on the
// slot is the hook's alone (pageStyle omits it). The scene's raster alignment
// snaps its draw to the same grid.

import { useLayoutEffect } from 'react'
import { deviceGridOffset } from '@munari/core'
import { readSurfaceDevicePixelRatio, subscribeSurfaceDevicePixelRatio } from './surfaceDevicePixelRatio'

/** A computed length in px, resolving percentages against `size`; NaN for a value it cannot resolve. */
function lengthPx(text: string, size: number): number {
  try {
    let px = 0
    for (const term of CSSNumericValue.parse(text).toSum('px', 'percent').values) {
      if (!(term instanceof CSSUnitValue)) return NaN
      px += term.unit === 'px' ? term.value : (term.value * size) / 100
    }
    return px
  } catch {
    return NaN
  }
}

/** The px a computed `translate` moves an element by; NaN when it moves along z or cannot be resolved. */
function translatePx(element: Element, translate: string): readonly [number, number] {
  // Percentages stay in the computed value and refer to the border box,
  // which the rect reports exactly while nothing above scales.
  const [tx = '0px', ty = '0px', tz = '0px'] = translate.split(/ (?![^(]*\))/)
  const box = element.getBoundingClientRect()
  return lengthPx(tz, 0) === 0 ? [lengthPx(tx, box.width), lengthPx(ty, box.height)] : [NaN, NaN]
}

interface DeviceGridReading {
  /** The slot's offset onto the device grid, or null when an ancestor rotates, scales or skews. */
  readonly offset: readonly [number, number] | null
  /** Whether an animation runs on a transformed ancestor, so the offset can change every frame. */
  readonly moving: boolean
}

/** What one element adds to the slot's transform. */
interface TransformTerms {
  readonly x: number
  readonly y: number
  readonly turned: boolean
  readonly moving: boolean
}

const UNTRANSFORMED: TransformTerms = { x: 0, y: 0, turned: false, moving: false }

function readTerms(element: Element, withTranslate: boolean): TransformTerms {
  const style = getComputedStyle(element)
  const { transform, rotate, scale } = style
  const translate = withTranslate ? style.translate : 'none'
  if (transform === 'none' && translate === 'none' && rotate === 'none' && scale === 'none') return UNTRANSFORMED
  const moving = element.getAnimations().some((animation) => animation.playState === 'running')
  const m = new DOMMatrix(transform === 'none' ? undefined : transform)
  const [tx, ty] = translate === 'none' ? [0, 0] : translatePx(element, translate)
  const x = m.e + tx
  const y = m.f + ty
  m.e = m.f = 0
  return { x, y, turned: rotate !== 'none' || scale !== 'none' || !m.isIdentity, moving }
}

// Ancestors already read in this pass. A pass is one synchronous run of the
// slots one observer delivery or one animation frame woke, and no script can
// write a style between two reads of it, so a shared ancestor is read once.
// Outside a pass, as in a slot's first read from its layout effect, another
// effect may write between two slots' reads, so nothing is kept.
let passTerms: Map<Element, TransformTerms> | null = null

function placeTogether(places: Iterable<() => void>): void {
  passTerms = new Map()
  try {
    for (const place of places) place()
  } finally {
    passTerms = null
  }
}

function ancestorTerms(element: Element): TransformTerms {
  const known = passTerms?.get(element)
  if (known) return known
  const terms = readTerms(element, true)
  passTerms?.set(element, terms)
  return terms
}

function readDeviceGrid(slot: Element, devicePixelRatio: number): DeviceGridReading {
  // The slot's own `translate` is the offset this module writes.
  let { x, y, turned, moving } = readTerms(slot, false)
  for (let element = slot.parentElement; element; element = element.parentElement) {
    const terms = ancestorTerms(element)
    x += terms.x
    y += terms.y
    turned ||= terms.turned
    moving ||= terms.moving
  }
  const offset = turned || Number.isNaN(x + y) ? null : ([deviceGridOffset(x, devicePixelRatio), deviceGridOffset(y, devicePixelRatio)] as const)
  return { offset, moving }
}

// ── shared wakes ────────────────────────────────────────────────────────────

// One observer watches every slot's chain, so a style write to an ancestor
// wakes all the slots under it in one pass.
const styleWatchers = new Map<Node, Set<() => void>>()
const STYLE_ATTRIBUTES: MutationObserverInit = { attributes: true, attributeFilter: ['style', 'class'] }
let styleObserver: MutationObserver | null = null

function placeStyled(records: readonly MutationRecord[]): void {
  const places = new Set<() => void>()
  for (const record of records) for (const place of styleWatchers.get(record.target) ?? []) places.add(place)
  placeTogether(places)
}

function watchStyles(elements: readonly Element[], place: () => void): () => void {
  const observer = (styleObserver ??= new MutationObserver(placeStyled))
  for (const element of elements) {
    let places = styleWatchers.get(element)
    if (!places) {
      styleWatchers.set(element, (places = new Set()))
      observer.observe(element, STYLE_ATTRIBUTES)
    }
    places.add(place)
  }
  return () => {
    for (const element of elements) {
      const places = styleWatchers.get(element)
      places?.delete(place)
      if (places?.size !== 0) continue
      styleWatchers.delete(element)
      if (!rewatchQueued) queueMicrotask(rewatchStyles)
      rewatchQueued = true
    }
  }
}

// A MutationObserver cannot stop watching one element, so once elements
// leave, it watches the rest again and delivers the records it held. Until
// then a record from a left element wakes nothing. One rebuild serves every
// Surface that unmounts in the same task.
let rewatchQueued = false

function rewatchStyles(): void {
  rewatchQueued = false
  const observer = styleObserver
  if (!observer) return
  const undelivered = observer.takeRecords()
  observer.disconnect()
  for (const element of styleWatchers.keys()) observer.observe(element, STYLE_ATTRIBUTES)
  placeStyled(undelivered)
}

// Slots under an ancestor that a running animation moves read on one shared
// animation frame, in one pass.
const movingPlaces = new Set<() => void>()
let movingFrame = 0

function placeMoving(): void {
  movingFrame = 0
  const places = [...movingPlaces]
  movingPlaces.clear()
  placeTogether(places)
}

function placeNextFrame(place: () => void): void {
  movingPlaces.add(place)
  movingFrame ||= requestAnimationFrame(placeMoving)
}

function cancelNextFrame(place: () => void): void {
  movingPlaces.delete(place)
  if (movingPlaces.size === 0 && movingFrame) {
    cancelAnimationFrame(movingFrame)
    movingFrame = 0
  }
}

// ── batched writes ─────────────────────────────────────────────────────────

// Offsets wait here until every Surface committing with them has read. A write
// between two reads makes the second read lay the page out again.
const pendingOffsets = new Map<HTMLElement, string>()

function writePendingOffsets(): void {
  for (const [slot, translate] of pendingOffsets) slot.style.translate = translate
  pendingOffsets.clear()
}

function queueOffset(slot: HTMLElement, translate: string): void {
  if (pendingOffsets.size === 0) queueMicrotask(writePendingOffsets)
  pendingOffsets.set(slot, translate)
}

export function usePageSlotDeviceGrid(slot: HTMLElement | null): void {
  useLayoutEffect(() => {
    if (!slot) return
    let written = ''
    const place = () => {
      const { offset, moving } = readDeviceGrid(slot, readSurfaceDevicePixelRatio())
      const next = offset && (offset[0] || offset[1]) ? `${offset[0]}px ${offset[1]}px` : ''
      if (next !== written) queueOffset(slot, (written = next))
      if (moving) placeNextFrame(place)
    }
    // A percentage translation follows its element's size.
    const resized = new ResizeObserver(place)
    const chain: Element[] = []
    for (let element: Element | null = slot; element; element = element.parentElement) {
      resized.observe(element)
      chain.push(element)
    }
    const stopStyles = watchStyles(chain, place)
    const wake = (event: Event) => { if (event.target instanceof Node && event.target.contains(slot)) place() }
    const events = new AbortController()
    for (const type of ['transitionrun', 'animationstart'] as const)
      slot.ownerDocument.addEventListener(type, wake, { capture: true, signal: events.signal })
    const stopDensity = subscribeSurfaceDevicePixelRatio(place)
    place()
    return () => {
      cancelNextFrame(place)
      resized.disconnect()
      stopStyles()
      events.abort()
      stopDensity()
      pendingOffsets.delete(slot)
      slot.style.translate = ''
    }
  }, [slot])
}
