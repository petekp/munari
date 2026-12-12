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
// the lab's logo does, wakes the hook on every frame: 360 reads a second at 240
// frames a second, 0.093 ms each, about 0.14 ms of main thread per frame
// (probe:idle-render logo, m2, 2026-12-11). Missed until the next wake: a Web Animations animation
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

function readDeviceGrid(slot: Element, devicePixelRatio: number): DeviceGridReading {
  let x = 0
  let y = 0
  let turned = false
  let moving = false
  for (let element: Element | null = slot; element; element = element.parentElement) {
    const style = getComputedStyle(element)
    const { transform, rotate, scale } = style
    // The slot's own `translate` is the offset this module writes.
    const translate = element === slot ? 'none' : style.translate
    if (transform === 'none' && translate === 'none' && rotate === 'none' && scale === 'none') continue
    moving ||= element.getAnimations().some((animation) => animation.playState === 'running')
    const m = new DOMMatrix(transform === 'none' ? undefined : transform)
    const [tx, ty] = translate === 'none' ? [0, 0] : translatePx(element, translate)
    x += m.e + tx
    y += m.f + ty
    m.e = m.f = 0
    turned ||= rotate !== 'none' || scale !== 'none' || !m.isIdentity
  }
  const offset = turned || Number.isNaN(x + y) ? null : ([deviceGridOffset(x, devicePixelRatio), deviceGridOffset(y, devicePixelRatio)] as const)
  return { offset, moving }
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
    let frame = 0
    const place = () => {
      const { offset, moving } = readDeviceGrid(slot, readSurfaceDevicePixelRatio())
      const next = offset && (offset[0] || offset[1]) ? `${offset[0]}px ${offset[1]}px` : ''
      if (next !== written) queueOffset(slot, (written = next))
      if (moving) frame ||= requestAnimationFrame(tick)
    }
    const tick = () => {
      frame = 0
      place()
    }
    // A percentage translation follows its element's size.
    const resized = new ResizeObserver(place)
    const styled = new MutationObserver(place)
    for (let element: Element | null = slot; element; element = element.parentElement) {
      resized.observe(element)
      styled.observe(element, { attributes: true, attributeFilter: ['style', 'class'] })
    }
    const wake = (event: Event) => { if (event.target instanceof Node && event.target.contains(slot)) place() }
    const events = new AbortController()
    for (const type of ['transitionrun', 'animationstart'] as const)
      slot.ownerDocument.addEventListener(type, wake, { capture: true, signal: events.signal })
    const stopDensity = subscribeSurfaceDevicePixelRatio(place)
    place()
    return () => {
      cancelAnimationFrame(frame)
      resized.disconnect()
      styled.disconnect()
      events.abort()
      stopDensity()
      pendingOffsets.delete(slot)
      slot.style.translate = ''
    }
  }, [slot])
}
