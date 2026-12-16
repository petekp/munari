// Panel placeholder — the Knobs panel's face in the page until its
// SceneSurface is shown.
//
// The law: a SceneSurface has no page presentation, so on a cold load the
// panel was absent until 1.66 s (docs/loading/decisions.md D2). The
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
import { RAIL_W } from './knobsEnvironmentBake'
import { TWO_COLUMN_W, panelUnderArt } from './knobsDock'
import { PANEL_RADIUS } from './knobsGeometry'
import { PANEL_EDGE_INSET, resizeWidth } from './knobsResize'

const ONE_COLUMN_H = 721
const TWO_COLUMN_H = 463
const COMPACT_H = 503

function openingBox(viewportWidth: number, viewportHeight: number) {
  if (panelUnderArt(viewportWidth))
    return { width: resizeWidth(viewportWidth - 2 * PANEL_EDGE_INSET, 0), height: COMPACT_H, underArt: true }
  if (ONE_COLUMN_H + 2 * PANEL_EDGE_INSET > viewportHeight)
    return { width: TWO_COLUMN_W, height: TWO_COLUMN_H, underArt: false }
  return { width: RAIL_W, height: ONE_COLUMN_H, underArt: false }
}

/** Stands in the page's fixed scroller, so the scroller's box is the window
 *  the scene measures the opening from. Read before paint. */
export function KnobsPanelPlaceholder() {
  const self = useRef<HTMLDivElement | null>(null)
  const [box, setBox] = useState<ReturnType<typeof openingBox> | null>(null)
  useLayoutEffect(() => {
    const page = self.current?.parentElement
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
        top: box.underArt ? 'auto' : '50%',
        bottom: box.underArt ? PANEL_EDGE_INSET : 'auto',
        right: PANEL_EDGE_INSET,
        zIndex: 0,
        width: box.width,
        height: box.height,
        borderRadius: PANEL_RADIUS,
        transform: box.underArt ? 'none' : 'translateY(-50%)',
        pointerEvents: 'none',
      }}
    />
  )
}
