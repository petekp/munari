// Surface portal — mounts the live HTML in its page slot or capture root.
//
// The law: an exclusive Surface adds one element to its parent, holding the
// page slot and the dock that parks the capture host. Selectors that count or
// match siblings then see the same element whether the page or the scene
// shows the content. With the dock beside the slot instead, `:nth-child` counted
// the dock, so a zebra row's stripe changed at every handoff and the rows after
// the Surface were striped by the wrong position: 10,964 px at DPR 1 and
// 42,670 px at DPR 2 (gate:handoff-fidelity fixture/gpu/rows, M2, 2026-12-12).
// The element is a box, so author styles aimed at the parent's children,
// such as `.grid > *`, reach it; a box hold hides its paint while the scene
// shows the content, and keeps the dock visible (decisions.md #128).

import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { buildSurfaceSlotStyle, SurfaceProps } from './surfaceDom'
import { SURFACE_DOCK_STYLE, SURFACE_ELEMENT_ATTRIBUTE } from '../primitives/surface/surfaceElementParts'

export function renderSurfacePortal(p: {
  /** The live HTML has a page slot to return to: an exclusive Surface's own content. */
  readonly pageSlot: boolean
  readonly target: SurfaceProps['target']
  readonly captureRoot: HTMLElement | null
  readonly pageSlotStyle: ReturnType<typeof buildSurfaceSlotStyle>
  readonly liveNode: ReactNode
  readonly setDockEl: (el: HTMLDivElement | null) => void
  readonly setPageEl: (el: HTMLDivElement | null) => void
  readonly setBoundaryEl: (el: HTMLDivElement | null) => void
}) {
  const dockNode = <div ref={p.setDockEl} style={SURFACE_DOCK_STYLE} />
  if (!p.pageSlot) {
    return (
      <>
        {dockNode}
        {p.captureRoot && createPortal(p.liveNode, p.captureRoot)}
      </>
    )
  }
  // The dock moves with the slot, so the capture root inherits what the page
  // copy inherits when a target places the slot elsewhere.
  const surfaceNode = (
    <div ref={p.target ? p.setBoundaryEl : undefined} {...{ [SURFACE_ELEMENT_ATTRIBUTE]: '' }}>
      <div ref={p.setPageEl} data-gpu-page-slot="" style={p.pageSlotStyle}>{p.liveNode}</div>
      {dockNode}
    </div>
  )
  return p.target ? <div style={{ display: 'contents' }}>{surfaceNode}</div> : surfaceNode
}
