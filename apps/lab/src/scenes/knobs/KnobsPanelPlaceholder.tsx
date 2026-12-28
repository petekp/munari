// Panel placeholder — the Knobs panel's face in the page until its
// SceneSurface is shown.
//
// The law: a SceneSurface has no page presentation, so on a cold load the
// panel was absent until 1.66 s (m2, 2026-11-26; decisions.md #82). The
// placeholder stands at the box the scene opens the panel at, with the
// captured root's own look. The scene measures that box from the laid-out
// panel (openingWidth in knobsDock); the placeholder has no panel to lay
// out, so it uses the heights the arrangements measured in Chrome
// (2026-12-16).
//
// Ownership: <Loading> reports when the panel is shown; Knobs places the
// panel in the scene.

import { useLayoutEffect, useRef, useState } from 'react'
import { useLoadingStatus } from '@petepetrash/munari'
import { RAIL_W } from './knobsDimensions'
import { openingWidth, pageExtent, panelDock, panelPlacement, sidewaysPanelHeight, UPRIGHT_PANEL_H } from './knobsDock'
import { PANEL_RADIUS } from './knobsGeometry'

const ONE_COLUMN_H = 721
const TWO_COLUMN_H = 463
const COMPACT_H = 503

function openingBox(viewportWidth: number, viewportHeight: number) {
  const dock = panelDock(viewportWidth, viewportHeight)
  const heightAt = (width: number) => {
    if (dock === 'upright') return UPRIGHT_PANEL_H
    if (dock === 'sideways') return sidewaysPanelHeight(viewportHeight)
    if (dock === 'under-art') return COMPACT_H
    return width === RAIL_W ? ONE_COLUMN_H : TWO_COLUMN_H
  }
  const width = openingWidth(viewportWidth, viewportHeight, heightAt)
  const height = heightAt(width)
  const overflowY = pageExtent({ width: viewportWidth, height: viewportHeight }, { width, height }).height > viewportHeight
  const { left, top } = panelPlacement({
    scrollerWidth: viewportWidth,
    scrollerHeight: viewportHeight,
    panelWidth: width,
    panelHeight: height,
    overflowX: false,
    overflowY,
  })
  return { width, height, left, top }
}

/** Reads the page's box, the window the scene measures the opening from,
 *  before paint. */
export function KnobsPanelPlaceholder() {
  const self = useRef<HTMLDivElement | null>(null)
  const [box, setBox] = useState<ReturnType<typeof openingBox> | null>(null)
  useLayoutEffect(() => {
    const page = self.current?.closest('.knb-page')
    if (page) setBox(openingBox(page.clientWidth, page.clientHeight))
  }, [])
  const loading = useLoadingStatus()
  const panelShown =
    loading.status === 'loaded' ||
    loading.entries.some((entry) => entry.kind === 'scene-surface' && entry.label === 'knobs-panel' && entry.status === 'shown')
  if (panelShown) return null
  if (!box) return <div ref={self} aria-hidden />
  return (
    <div
      className="knb-panel"
      aria-hidden
      ref={self}
      style={{
        position: 'fixed',
        ...box,
        zIndex: 0,
        borderRadius: PANEL_RADIUS,
        pointerEvents: 'none',
      }}
    />
  )
}
