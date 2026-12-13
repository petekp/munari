// Surface element — the one element a Surface.HTML adds to its parent: the
// page slot holding the live root, then the dock that parks the capture host.
// Selectors that count or match siblings then see the same element on the
// page and in the scene, and the author's page class and style land on the
// element that sits in the parent's layout; PageBinding hides its box while
// the scene shows the content (decisions.md #128).

import type { CSSProperties, ReactNode } from 'react'
import { HOST_SPACE_MARKER_STYLE } from './surfaceHostSpace'
import { SURFACE_DOCK_STYLE, SURFACE_ELEMENT_ATTRIBUTE } from './surfaceElementParts'

type ElementRef = (element: HTMLElement | null) => void

/** Each element prop is the ref callback for that element. */
export function SurfaceElement({ as: Tag, box, page, liveRoot, dock, marker, hidden, pageClassName, pageStyle, slotStyle, children }: {
  as: 'div' | 'span'
  box: ElementRef
  page: ElementRef
  liveRoot: ElementRef
  dock: ElementRef
  marker: ElementRef
  hidden: boolean | undefined
  pageClassName: string | undefined
  pageStyle: CSSProperties | undefined
  slotStyle: CSSProperties
  children: ReactNode
}) {
  return <Tag ref={box} {...{ [SURFACE_ELEMENT_ATTRIBUTE]: '' }} className={pageClassName} style={pageStyle}>
    <Tag ref={page} data-munari-page="" hidden={hidden} style={slotStyle}><Tag ref={liveRoot} data-api-live="">{children}</Tag></Tag>
    <Tag ref={dock} style={SURFACE_DOCK_STYLE}>
      <Tag ref={marker} style={HOST_SPACE_MARKER_STYLE}/>
    </Tag>
  </Tag>
}
