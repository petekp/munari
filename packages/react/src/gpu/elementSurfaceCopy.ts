// ElementSurface copy — follows an element's kept copy into the /gpu Surface
// that draws it (decisions.md #124).
//
// The law: each copy lands in one step. The capture root takes the copy's
// store size, the content box history takes the copy's box from the next DOM
// read on, and the source repaints, so every paint uploads with the box it
// was read with. Before each build the canvas is asked whether it can draw
// the copy where the page draws the element (elementPlacement.ts). A refusal
// stops the drawing and names itself in the status; the next change asks
// again.
//
// Ownership: elementCopyFollow.ts decides when to build, elementCopy.ts
// builds, and Surface.tsx draws what lands here.

import type { RefObject } from 'react'
import { applyCopyScrolls } from '../primitives/domSnapshot'
import { followElementCopy, type ElementCopyFollow, type ElementCopyFollowing } from '../primitives/elementCopyFollow'
import { elementPlacementRefusal } from '../primitives/elementPlacement'
import { createContentBoxHistory, type SurfaceContentBox } from '../primitives/surface/surfaceContentBoxes'
import type { SurfaceRefreshMode } from './surfaceDom'
import type { CopyFootprint, SurfaceCopyState, SurfaceRuntime } from './surfaceRuntime'

/** What an ElementSurface's `refresh` follows of what the element does on its own, as a Surface's `refresh` does for its children. */
const FOLLOWING = { live: 'live', auto: 'mutations', manual: 'input' } as const satisfies Record<SurfaceRefreshMode, ElementCopyFollowing>

export interface ElementSurfaceCopyParams<T> {
  readonly surface: SurfaceRuntime<T>
  readonly element: HTMLElement
  readonly exclude: string | undefined
  readonly refresh: () => SurfaceRefreshMode
  readonly liveRoot: HTMLDivElement
  readonly captureRoot: HTMLDivElement
  /** Holds the running follow, so `refreshKey` can rebuild the copy. */
  readonly follow: RefObject<ElementCopyFollow | null>
  /** The copy's box changed size: the Surface's plane is the box. */
  readonly onBox: (width: number, height: number) => void
}

export function startElementSurfaceCopy<T>(params: ElementSurfaceCopyParams<T>): () => void {
  const { surface, element, exclude, refresh, liveRoot, captureRoot, follow, onBox } = params
  const { host } = surface.inputs
  const copy: SurfaceCopyState = { refusal: 'preparing', store: null, boxes: createContentBoxHistory<CopyFootprint>() }
  surface.copy = copy
  surface.gpu.upload.contentBoxes = copy.boxes
  const wrapper = document.createElement('div')
  wrapper.style.cssText = 'display:block;position:relative;margin:0;padding:0;border:0;overflow:hidden;'
  liveRoot.replaceChildren(wrapper)
  const settle = (refusal: SurfaceCopyState['refusal']) => {
    if (copy.refusal === refusal) return
    copy.refusal = refusal
    surface.requestPresentation()
  }
  const following = followElementCopy(element, {
    exclude,
    following: () => FOLLOWING[refresh()],
    admit() {
      const refusal = host.canvas ? elementPlacementRefusal(element, host.canvas) : null
      if (refusal) settle(refusal)
      return refusal === null
    },
    onCopy(copied) {
      const [width, height] = copied.size
      wrapper.replaceChildren(copied.root)
      wrapper.style.width = `${width}px`
      wrapper.style.height = `${height}px`
      captureRoot.style.width = `${width}px`
      captureRoot.style.height = `${height}px`
      copy.store = copied.size
      const source = surface.source
      const footprint = copyFootprint(copied.box, window.devicePixelRatio || 1)
      copy.boxes.set(source?.nextRead() ?? 0, surface.gpu.tex?.uploadedRead() ?? -1, footprint)
      source?.setSize(width, height)
      onBox(footprint.width, footprint.height)
      applyCopyScrolls(copied.scrolls)
      settle(null)
      surface.source?.repaint({ immediate: true })
    },
    onFailure(error, copying) {
      if (copying && error instanceof copying.ElementCopyRefused) {
        settle(error.code)
        return
      }
      settle('preparing')
      if (!(copying && error instanceof copying.ElementCopyUnmeasured)) reportError(error)
    },
  })
  follow.current = following
  const stopReady = host.onReady(following.refresh)
  return () => {
    stopReady()
    following.stop()
    follow.current = null
    surface.copy = null
    surface.gpu.upload.contentBoxes = null
    liveRoot.replaceChildren()
  }
}

// A box edge within this many device pixels of a whole pixel lies on it: CSS
// layout snaps to 1/64 px, so float error stays far below it.
const ON_PIXEL = 1 / 1024

/** `box` rounded out to the whole device pixels of a store at `dpr`. */
export function copyFootprint(box: SurfaceContentBox, dpr: number): CopyFootprint {
  const left = Math.floor(box.x * dpr + ON_PIXEL) / dpr
  const top = Math.floor(box.y * dpr + ON_PIXEL) / dpr
  const right = Math.ceil((box.x + box.width) * dpr - ON_PIXEL) / dpr
  const bottom = Math.ceil((box.y + box.height) * dpr - ON_PIXEL) / dpr
  return { x: left, y: top, width: right - left, height: bottom - top, element: box }
}
