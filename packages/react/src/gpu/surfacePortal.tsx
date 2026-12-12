// Surface portal — mounts the live HTML in its page slot or capture root.

import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { buildSurfaceSlotStyle, SurfaceProps } from './surfaceDom'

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
  const dockNode = <div ref={p.setDockEl} style={{ display: 'contents', pointerEvents: 'none' }} />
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
  const pageNode = (
    <>
      {dockNode}
      <div ref={p.setPageEl} data-gpu-page-slot="" style={p.pageSlotStyle}>{p.liveNode}</div>
    </>
  )
  return p.target ? (
    <div style={{ display: 'contents' }}>
      <div ref={p.setBoundaryEl} style={{ display: 'contents' }}>{pageNode}</div>
    </div>
  ) : (
    pageNode
  )
}
