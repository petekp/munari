// The panel's berth — where it stands in the window, the room it leaves
// the art, and the width it opens at.
//
// The berth is the right edge, PANEL_EDGE_INSET in, on every window: a
// resize grows the panel to the left from its lower-left grip. What the
// window decides is the rest. A wide window centres the panel beside the
// art. Below PANEL_UNDER_ART_BELOW_W it stands at the foot of the window
// under the art, as wide as the inset allows, and the art takes the room
// above it: on a 390 px phone the docked panel covered the art, so a dial
// turned something the visitor could not see (2026-12-15). A window too
// short for the one-column panel opens it in two columns: at 1366×768 the
// 721 px panel hid the power switch below the 696 px frame, and two
// columns are 463 px.
//
// In a narrow and short window the panel is taller than the window, so the art
// keeps the top of it, the panel follows, and the page scrolls. On a phone the
// panel is two rows of four, under the art when the phone is upright and beside
// it when it is sideways. It leaves out its title, its handle and its grip, so
// every control shows without a scroll.
//
// Knobs.tsx owns the DOM and the scene; this module owns the arithmetic
// both of them place the panel by.

import { SIDEWAYS_MAX_H, UPRIGHT_BELOW_W } from '../../lib/phoneWindow'
import { RAIL_W } from './knobsDimensions'
import { PANEL_EDGE_INSET, resizeWidth } from './knobsResize'

export type PanelDock = 'beside' | 'under-art' | 'upright' | 'sideways'

interface Box {
  readonly width: number
  readonly height: number
}

/** Below this window width the panel stands under the art. Beside it,
 *  the opening panel and its insets would cover over half the window. */
export const PANEL_UNDER_ART_BELOW_W = 2 * (RAIL_W + 2 * PANEL_EDGE_INSET)

/** The narrowest panel in two columns: the 480 px content-box query in
 *  knobsArrangements.css plus the panel's 16 px side padding.
 *  `openingWidth` keeps it only when the measured panel is shorter. */
const TWO_COLUMN_W = 512

/** Less room than this above the panel and the art keeps the whole
 *  window: a picture this small no longer reads as the room. */
const ART_MIN_H = 120

/** The art's box in a window too short for the panel under it: the height the
 *  picture was drawn at, and never so much that no control shows below it. */
const SCROLLED_ART_H = 300
const SCROLLED_ART_SHARE = 0.65

/** The sideways panel takes just over half the window, 434 px of 844, and the
 *  art the rest. Below 386 px a readout no longer fits its station. */
const SIDEWAYS_PANEL_SHARE = 434 / 844
const SIDEWAYS_PANEL_MIN_W = 386
const SIDEWAYS_PANEL_MAX_W = 434

/** The sideways panel's height for a window: two stations, the gap and the
 *  padding knobsArrangements.css gives them. */
export function sidewaysPanelHeight(viewportHeight: number): number {
  return Math.min(302, Math.max(226, viewportHeight - 12))
}

/** The upright panel's height: two stations of 124 px, the gap and the padding
 *  knobsArrangements.css gives them. */
export const UPRIGHT_PANEL_H = 270

let coarsePointer: MediaQueryList | null = null
function pressesWithFinger(): boolean {
  coarsePointer ??= matchMedia('(pointer: coarse)')
  return coarsePointer.matches
}

export function panelDock(viewportWidth: number, viewportHeight: number): PanelDock {
  if (pressesWithFinger()) {
    if (viewportWidth < UPRIGHT_BELOW_W) return 'upright'
    if (viewportHeight <= SIDEWAYS_MAX_H) return 'sideways'
  }
  return viewportWidth < PANEL_UNDER_ART_BELOW_W ? 'under-art' : 'beside'
}

export function standsUnderArt(dock: PanelDock): boolean {
  return dock === 'under-art' || dock === 'upright'
}

/** The room the panel keeps from the window's edges. */
export function panelInset(dock: PanelDock) {
  if (dock === 'upright') return { x: 8, y: 8 }
  return dock === 'sideways' ? { x: 14, y: 6 } : { x: PANEL_EDGE_INSET, y: PANEL_EDGE_INSET }
}

/** How much of its resting tilt the panel keeps. One CSS px is one world unit,
 *  so on a 318 px window the camera stands 414 px away, and the full tilt drew
 *  the sideways panel's right edge past the window. About a third of it stays
 *  inside the inset. */
export function restingTiltShare(viewportWidth: number, viewportHeight: number): number {
  const dock = panelDock(viewportWidth, viewportHeight)
  return dock === 'sideways' || dock === 'upright' ? 0.35 : 1
}

/** The width the panel opens at. `heightAt` lays the panel out at a
 *  width and returns its height; the caller then sets the width this
 *  returns. */
export function openingWidth(viewportWidth: number, viewportHeight: number, heightAt: (width: number) => number): number {
  const dock = panelDock(viewportWidth, viewportHeight)
  if (dock === 'upright') return viewportWidth - 2 * panelInset(dock).x
  if (dock === 'under-art') return resizeWidth(viewportWidth - 2 * PANEL_EDGE_INSET, 0)
  if (dock === 'sideways')
    return Math.round(Math.min(SIDEWAYS_PANEL_MAX_W, Math.max(SIDEWAYS_PANEL_MIN_W, viewportWidth * SIDEWAYS_PANEL_SHARE)))
  const oneColumn = heightAt(RAIL_W)
  if (oneColumn + 2 * PANEL_EDGE_INSET <= viewportHeight) return RAIL_W
  return heightAt(TWO_COLUMN_W) < oneColumn ? TWO_COLUMN_W : RAIL_W
}

/** The art's box, from the window's top left corner. */
export function artBox(window: Box, panel: Box): Box {
  const dock = panelDock(window.width, window.height)
  if (dock === 'beside') return window
  if (dock === 'sideways') return { width: window.width - panel.width - 2 * panelInset(dock).x, height: window.height }
  const above = window.height - panel.height - 2 * panelInset(dock).y
  if (above < 0) return { width: window.width, height: Math.round(Math.min(SCROLLED_ART_H, window.height * SCROLLED_ART_SHARE)) }
  return { width: window.width, height: above < ART_MIN_H ? window.height : above }
}

/** Where a panel taller than its window starts down the page. */
function scrolledTop(window: Box, panel: Box): number {
  const dock = panelDock(window.width, window.height)
  return standsUnderArt(dock) ? artBox(window, panel).height : panelInset(dock).y
}

/** The page's scrolled size: the window, or the panel with its insets where
 *  that is larger. */
export function pageExtent(window: Box, panel: Box): Box {
  const inset = panelInset(panelDock(window.width, window.height))
  const tooTall = panel.height + 2 * inset.y > window.height
  return {
    width: Math.max(window.width, panel.width + 2 * inset.x),
    height: tooTall ? scrolledTop(window, panel) + panel.height + inset.y : window.height,
  }
}

export interface DockView {
  scrollerWidth: number
  scrollerHeight: number
  panelWidth: number
  panelHeight: number
  overflowX: boolean
  overflowY: boolean
}

/** The panel's top-left corner in the page's scroll coordinates. An axis
 *  that overflows scrolls, and the panel sits at its start. */
export function panelPlacement(view: DockView) {
  const window = { width: view.scrollerWidth, height: view.scrollerHeight }
  const panel = { width: view.panelWidth, height: view.panelHeight }
  const dock = panelDock(window.width, window.height)
  const inset = panelInset(dock)
  const left = view.overflowX ? inset.x : window.width - inset.x - panel.width
  const top = view.overflowY
    ? scrolledTop(window, panel)
    : standsUnderArt(dock)
      ? window.height - inset.y - panel.height
      : (window.height - panel.height) / 2
  return { left, top }
}

/** The panel's resting centre on the z = 0 plane, where one world unit is
 *  one CSS px and y points up from the window's centre. */
export function berthCenter(view: DockView) {
  const { left, top } = panelPlacement(view)
  return {
    x: left + view.panelWidth / 2 - view.scrollerWidth / 2,
    y: view.scrollerHeight / 2 - top - view.panelHeight / 2,
  }
}

interface UvBox {
  uMin: number
  uMax: number
  vMin: number
  vMax: number
}

/** The scroll offsets that bring an anchor's box inside the inset margin;
 *  the current ones on an axis where it already is. */
export function revealScroll(anchor: UvBox, view: DockView, scrollLeft: number, scrollTop: number) {
  const { left: panelLeft, top: panelTop } = panelPlacement(view)
  const inset = panelInset(panelDock(view.scrollerWidth, view.scrollerHeight))
  const reveal = (start: number, end: number, scroll: number, size: number, room: number) =>
    start - scroll < room ? start - room : end - scroll > size - room ? end - size + room : scroll
  return {
    scrollLeft: view.overflowX
      ? reveal(panelLeft + anchor.uMin * view.panelWidth, panelLeft + anchor.uMax * view.panelWidth, scrollLeft, view.scrollerWidth, inset.x)
      : scrollLeft,
    scrollTop: view.overflowY
      ? reveal(panelTop + (1 - anchor.vMax) * view.panelHeight, panelTop + (1 - anchor.vMin) * view.panelHeight, scrollTop, view.scrollerHeight, inset.y)
      : scrollTop,
  }
}
