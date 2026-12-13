// Surface element — the one element a Surface.HTML adds to its parent: the
// page slot holding the live root, then the dock that parks the capture host.
// Selectors that count or match siblings then see the same element on the
// page and in the scene; PageBinding hides its box while the scene shows the
// content (decisions.md #127).

import type { CSSProperties, ReactNode } from 'react'
import { HOST_SPACE_MARKER_STYLE } from './surfaceHostSpace'

type ElementRef = (element: HTMLElement | null) => void

/** Each element prop is the ref callback for that element. */
export function SurfaceElement({ as: Tag, box, page, liveRoot, dock, marker, hidden, className, style, children }: {
  as: 'div' | 'span'
  box: ElementRef
  page: ElementRef
  liveRoot: ElementRef
  dock: ElementRef
  marker: ElementRef
  hidden: boolean | undefined
  className: string | undefined
  style: CSSProperties
  children: ReactNode
}) {
  return <Tag ref={box} data-munari-surface="">
    <Tag ref={page} data-munari-page="" hidden={hidden} className={className} style={style}><Tag ref={liveRoot} data-api-live="">{children}</Tag></Tag>
    <Tag ref={dock} style={{display:'contents',pointerEvents:'none'}}>
      <Tag ref={marker} style={HOST_SPACE_MARKER_STYLE}/>
    </Tag>
  </Tag>
}
