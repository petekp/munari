// Follow placement — keeps a presenter right when its canvas or its page box
// moves with no frame to say so.
//
// The law (decisions/surface.md #42): the watch runs while the scene holds the
// Surface, since a layout shift moves a box with no scroll or resize to report
// it. A mesh matched to its page box needs a frame when that box moved against
// the canvas (decisions/canvas-frames.md #153). When both moved together, the
// drawn pixels are right and only the live content under the pointer is not:
// its parked host is fixed to the window, so it is placed again.
//
// Ownership: SurfaceMesh places the mesh in each frame and the host in
// `stepRoute`. The canvas's host decides whether a frame is drawn now, or once
// the canvas is back in the window.

import { useEffect, type RefObject } from 'react'
import { placeOnCanvas, samePlace, type PlaceOnCanvas } from './canvasScroll'
import type { SurfaceStore } from './surfaceHandleTypes'
import type { SurfaceHost } from './surfaceHostTypes'
import { watchSurfacePlacement } from './surfacePlacement'
import { pageBoxOf, type SurfacePartPublication } from './surfaceSourceRuntime'

export function useFollowPlacement({ matches, store, part, canvas, host, invalidate, stepRoute }: {
  /** Whether the mesh stands on its page box. */
  readonly matches: boolean
  readonly store: SurfaceStore
  readonly part: SurfacePartPublication | null | undefined
  readonly canvas: HTMLCanvasElement
  /** Null for a mesh in a Canvas that is not a SurfaceCanvas, which then draws at once. */
  readonly host: SurfaceHost | null
  readonly invalidate: () => void
  /** Places the live content under the pointer where the mesh stands now. */
  readonly stepRoute: RefObject<() => void>
}): void {
  useEffect(() => {
    let stop: (() => void) | null = null
    let asked: PlaceOnCanvas | null = null
    // Says yes once for each move, whether the scroll or the watch asks first.
    const movedOnCanvas = () => {
      const box = matches ? pageBoxOf(part) : null
      if (!box) return false
      const place = placeOnCanvas(box.getBoundingClientRect(), canvas.getBoundingClientRect())
      if (asked && samePlace(asked, place)) return false
      asked = place
      return true
    }
    const follow = () => {
      if (!movedOnCanvas()) stepRoute.current()
      else if (host?.runtime) host.runtime.placeChanged()
      else invalidate()
    }
    const start = () => {
      const stopWatch = watchSurfacePlacement(matches ? [() => pageBoxOf(part), () => canvas] : [() => canvas], follow)
      const release = host?.registerPlaced(movedOnCanvas)
      return () => { stopWatch(); release?.(); asked = null }
    }
    const sync = () => {
      if (!store.holdsPage()) stop ??= start()
      else { stop?.(); stop = null }
    }
    const unsubscribe = store.subscribeHold(sync)
    sync()
    return () => { unsubscribe(); stop?.() }
  }, [matches, store, part, canvas, host, invalidate, stepRoute])
}
