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
// Knobs.tsx owns the DOM and the scene; this module owns the arithmetic
// both of them place the panel by.

import { RAIL_W } from './knobsEnvironmentBake'
import { PANEL_EDGE_INSET, resizeWidth } from './knobsResize'

/** Below this window width the panel stands under the art. Beside it,
 *  the opening panel and its insets would cover over half the window. */
export const PANEL_UNDER_ART_BELOW_W = 2 * (RAIL_W + 2 * PANEL_EDGE_INSET)

/** The narrowest panel in two columns: the 480 px content-box query in
 *  knobsArrangements.css plus the panel's 16 px side padding.
 *  `openingWidth` keeps it only when the measured panel is shorter. */
export const TWO_COLUMN_W = 512

/** Less room than this above the panel and the art keeps the whole
 *  window: a picture this small no longer reads as the room. */
const ART_MIN_H = 120

export function panelUnderArt(viewportWidth: number): boolean {
  return viewportWidth < PANEL_UNDER_ART_BELOW_W
}

/** The width the panel opens at. `heightAt` lays the panel out at a
 *  width and returns its height; the caller then sets the width this
 *  returns. */
export function openingWidth(viewportWidth: number, viewportHeight: number, heightAt: (width: number) => number): number {
  if (panelUnderArt(viewportWidth)) return resizeWidth(viewportWidth - 2 * PANEL_EDGE_INSET, 0)
  const oneColumn = heightAt(RAIL_W)
  if (oneColumn + 2 * PANEL_EDGE_INSET <= viewportHeight) return RAIL_W
  return heightAt(TWO_COLUMN_W) < oneColumn ? TWO_COLUMN_W : RAIL_W
}

/** The height of the art's box at the top of the window. */
export function artHeight(viewportWidth: number, viewportHeight: number, panelHeight: number): number {
  if (!panelUnderArt(viewportWidth)) return viewportHeight
  const above = viewportHeight - panelHeight - 2 * PANEL_EDGE_INSET
  return above < ART_MIN_H ? viewportHeight : above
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
  const left = view.overflowX ? PANEL_EDGE_INSET : view.scrollerWidth - PANEL_EDGE_INSET - view.panelWidth
  const top = view.overflowY
    ? PANEL_EDGE_INSET
    : panelUnderArt(view.scrollerWidth)
      ? view.scrollerHeight - PANEL_EDGE_INSET - view.panelHeight
      : (view.scrollerHeight - view.panelHeight) / 2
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
  const reveal = (start: number, end: number, scroll: number, size: number) =>
    start - scroll < PANEL_EDGE_INSET
      ? start - PANEL_EDGE_INSET
      : end - scroll > size - PANEL_EDGE_INSET
        ? end - size + PANEL_EDGE_INSET
        : scroll
  return {
    scrollLeft: view.overflowX
      ? reveal(panelLeft + anchor.uMin * view.panelWidth, panelLeft + anchor.uMax * view.panelWidth, scrollLeft, view.scrollerWidth)
      : scrollLeft,
    scrollTop: view.overflowY
      ? reveal(panelTop + (1 - anchor.vMax) * view.panelHeight, panelTop + (1 - anchor.vMin) * view.panelHeight, scrollTop, view.scrollerHeight)
      : scrollTop,
  }
}
