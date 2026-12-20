// ElementSurface copy — follows an element's kept copy into the /gpu Surface
// that draws it (decisions.md #124).
//
// The law: each copy lands in one step. The capture root takes the copy's
// store size, the content box history takes the copy's box from the next DOM
// read on, and the source repaints, so every paint uploads with the box it
// was read with. Before each build the canvas is asked whether it can draw
// the copy where the page draws the element (elementPlacement.ts). A refusal
// stops the drawing and names itself in the status, ahead of anything the
// copy itself reports; the next change asks again. The copy reads only the
// page, so a canvas that comes ready, first or after a renderer loss, is
// asked about the copy already built, and every copy is asked again as it
// lands. Only a build a placement refusal turned down leaves the copy to
// build again. A refusal the Surface published stands while the build it
// turned down waits, and while a build admitted after it runs: the copy on
// hand is behind the page then, so a canvas that comes ready does not lift
// the refusal onto it. A copy that lands while the status says the copy is
// behind keeps it raised until the scene draws an upload of a paint taken
// from that copy: the copy reaches the scene only through the repaint it
// asks for.
//
// The fault (2026-12-14, m2 headless Chrome): a canvas coming ready rebuilt
// the copy. An ElementSurface that mounts with its canvas builds its first
// copy 10–50 ms before WebGPU is ready, so every such page built its element
// twice: 5–9 ms more on a form, and on a 1,665-element grid 764–784 ms on
// native and 2.2 s on snapDOM, all after the first drawn frame. And
// (2026-12-20, gate:stress-page on CI's SwiftShader runner) the status
// cleared as the copy landed, a frame or more before the scene drew it: 5 of
// 8 ElementSurfaces reporting copyBehind false still drew the old color, and
// the next frame drew all 8 in the new one.
//
// Ownership: elementCopyFollow.ts decides when to build, elementCopy.ts
// builds, and Surface.tsx draws what lands here.

import type { RefObject } from 'react'
import { stopMotionAt, type StoppedMotion } from '@munari/core'
import { applyCopyScrolls } from '../primitives/domSnapshot'
import { followElementCopy, type ElementCopyFollow, type ElementCopyFollowing } from '../primitives/elementCopyFollow'
import { elementPlacementRefusal, type ElementPlacementRefusal } from '../primitives/elementPlacement'
import { createContentBoxHistory } from '../primitives/surface/surfaceContentBoxes'
import type { SurfaceRefreshMode } from './surfaceDom'
import { copyFootprint } from '../primitives/elementFootprint'
import type { ShownCopy, SurfaceCopyState, SurfaceRuntime } from './surfaceRuntimeTypes'

/** What the page's copy allows, before the canvas's placement answer outranks it. */
type CopyState = Exclude<SurfaceCopyState['refusal'], ElementPlacementRefusal>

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
  let stopped: { read: number; readonly motion: StoppedMotion } | null = null
  const uploadedRead = () => surface.gpu.tex?.uploadedRead() ?? -1
  /** The follow's own report that the copy on show is older than the element. */
  let followBehind = false
  /** The first read that paints the copy that landed while behind, until the scene draws an upload of it. */
  let drawnFrom: number | null = null
  const wrapper = document.createElement('div')
  wrapper.style.cssText = 'display:block;position:relative;margin:0;padding:0;border:0;'
  // The element holds its text for selection and find-in-page; the hold
  // lifts this only while it hides the element (decisions.md #125).
  wrapper.inert = true
  const copy: SurfaceCopyState = {
    refusal: 'preparing', store: null, standIn: wrapper, boxes: createContentBoxHistory<ShownCopy>(),
    get behind() {
      return followBehind || (drawnFrom !== null && surface.inScene)
    },
    motionStop() {
      const read = uploadedRead()
      const shown = refresh() === 'live' ? null : copy.boxes.at(read)
      if (!shown) return null
      return () => {
        const held = { read, motion: stopMotionAt(element, shown.motion) }
        stopped = held
        return () => {
          held.motion.resume()
          stopped = null
        }
      }
    },
    followShownCopy() {
      const read = uploadedRead()
      if (drawnFrom !== null && read >= drawnFrom) {
        drawnFrom = null
        surface.publishStatus()
      }
      if (!stopped || read === stopped.read) return
      stopped.read = read
      const shown = copy.boxes.at(read)
      if (shown) stopped.motion.moveTo(shown.motion)
    },
  }
  surface.copy = copy
  surface.gpu.upload.contentBoxes = copy.boxes
  liveRoot.replaceChildren(wrapper)
  surface.syncDomHold()
  const settle = (refusal: SurfaceCopyState['refusal']) => {
    if (copy.refusal === refusal) return
    copy.refusal = refusal
    surface.requestPresentation()
  }
  // The last canvas's answer outlives the canvas: a renderer loss leaves no
  // canvas to ask until the next comes ready, and the element has not moved.
  let placement: ElementPlacementRefusal | null = null
  let copyState: CopyState = 'preparing'
  // The placement refusal standing until a build lands or fails:
  // 'turned-down' when it turned a build down, so the copy is behind the page;
  // 'refused' when it came as a copy landed or a canvas came ready;
  // 'rebuilding' while a build admitted after it runs.
  let standingRefusal: 'turned-down' | 'refused' | 'rebuilding' | null = null
  const askPlacement = () => {
    if (host.canvas) placement = elementPlacementRefusal(element, host.canvas)
  }
  const publish = () => settle(placement ?? copyState)
  const following = followElementCopy(element, {
    exclude,
    following: () => FOLLOWING[refresh()],
    admit() {
      askPlacement()
      if (placement) {
        standingRefusal = 'turned-down'
        publish()
        return false
      }
      if (standingRefusal) standingRefusal = 'rebuilding'
      return true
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
      const firstRead = source?.nextRead() ?? 0
      copy.boxes.set(firstRead, surface.gpu.tex?.uploadedRead() ?? -1, { ...footprint, motion: copied.motion })
      drawnFrom = followBehind ? firstRead : null
      source?.setSize(width, height)
      onBox(footprint.width, footprint.height)
      applyCopyScrolls(copied.scrolls)
      copyState = null
      askPlacement()
      publish()
      standingRefusal = placement ? 'refused' : null
      surface.source?.repaint({ immediate: true })
    },
    onFailure(error, copying) {
      drawnFrom = null
      const refused = copying && error instanceof copying.ElementCopyRefused
      copyState = refused ? error.code : 'preparing'
      askPlacement()
      publish()
      standingRefusal = placement ? 'refused' : null
      if (!refused && !(copying && error instanceof copying.ElementCopyUnmeasured)) reportError(error)
    },
    onBehind(behind) {
      followBehind = behind
      if (behind) drawnFrom = null
      surface.requestPresentation()
    },
  })
  follow.current = following
  const stopReady = host.onReady(() => {
    askPlacement()
    if (placement) {
      publish()
      if (!standingRefusal) standingRefusal = 'refused'
      return
    }
    if (standingRefusal === 'rebuilding') return
    if (standingRefusal === 'turned-down') {
      following.refresh()
      return
    }
    publish()
    standingRefusal = null
  })
  return () => {
    stopReady()
    following.stop()
    follow.current = null
    surface.copy = null
    surface.gpu.upload.contentBoxes = null
    liveRoot.replaceChildren()
    surface.syncDomHold()
  }
}
