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
import { documentTime, poseTimeAfterStops, stopMotionAt, type MotionStop, type StoppedMotion } from '@munari/core'
import { applyCopyScrolls } from '../primitives/domSnapshot'
import { followElementCopy, type ElementCopyFollow, type ElementCopyFollowing } from '../primitives/elementCopyFollow'
import { elementPlacementRefusal } from '../primitives/elementPlacement'
import { createContentBoxHistory } from '../primitives/surface/surfaceContentBoxes'
import type { SurfaceRefreshMode } from './surfaceDom'
import { copyFootprint } from '../primitives/elementFootprint'
import type { ShownCopy, SurfaceCopyState, SurfaceRuntime } from './surfaceRuntimeTypes'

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
  const stops: MotionStop[] = []
  let stopped: { read: number; at: number; readonly from: number; readonly motion: StoppedMotion } | null = null
  const uploadedRead = () => surface.gpu.tex?.uploadedRead() ?? -1
  const poseTime = (shown: ShownCopy) => {
    const live = stops.filter((stop) => stop.until > shown.readAt)
    stops.splice(0, stops.length, ...live)
    return poseTimeAfterStops(shown.readAt, stops)
  }
  const copy: SurfaceCopyState = {
    refusal: 'preparing', behind: false, store: null, boxes: createContentBoxHistory<ShownCopy>(),
    motionStop() {
      const read = uploadedRead()
      const shown = refresh() === 'live' ? null : copy.boxes.at(read)
      if (!shown) return null
      return () => {
        const at = poseTime(shown)
        const held = { read, at, from: documentTime(), motion: stopMotionAt(element, at) }
        stopped = held
        return () => {
          held.motion.resume()
          stops.push({ at: held.at, from: held.from, until: documentTime() })
          stopped = null
        }
      }
    },
    followShownCopy() {
      const read = uploadedRead()
      if (!stopped || read === stopped.read) return
      const shown = copy.boxes.at(read)
      stopped.read = read
      // A copy read during the stop shows the stopped pose already.
      if (!shown || shown.readAt >= stopped.from) return
      stopped.at = poseTime(shown)
      stopped.motion.moveTo(stopped.at)
    },
  }
  surface.copy = copy
  surface.gpu.upload.contentBoxes = copy.boxes
  const wrapper = document.createElement('div')
  wrapper.style.cssText = 'display:block;position:relative;margin:0;padding:0;border:0;'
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
      const footprint = copyFootprint(copied, window.devicePixelRatio || 1)
      copy.boxes.set(source?.nextRead() ?? 0, surface.gpu.tex?.uploadedRead() ?? -1, { ...footprint, readAt: copied.readAt })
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
    onBehind(behind) {
      copy.behind = behind
      surface.requestPresentation()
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
