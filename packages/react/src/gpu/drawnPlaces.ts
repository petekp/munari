// Drawn places — where each page box a frame read stood on the canvas.
//
// The law: a box that moves with the canvas needs no draw, and one that moves
// against it does. A card in a list that scrolls over the canvas is the second
// kind, and so is one fixed to the window inside a scrolling page. The scroll
// alone cannot tell them apart. The placement watch (scenePlacement.ts) sees
// it too, one frame late. A Surface past the residency band is not drawn
// (`surfaceRest.ts`), so its return into the band needs a draw as well.
//
// Ownership: `gpuEngine.ts` records the places with each draw and asks after a
// scroll or a move of the canvas.

import { placeOnCanvas, samePlace, type PlaceOnCanvas } from '../primitives/surface/canvasScroll'
import { hostInternals, type GpuHost } from './host'
import { isPastResidencyBand } from './overscan'

/** A page box a frame read: a Surface's slot, or the page copy that holds its place. */
export interface DrawnBox {
  readonly element: () => Element | null | undefined
  readonly rect: DOMRect | null
  /** Whether it is a Surface at rest past the residency band, which this frame did not draw. */
  readonly rests?: boolean
}

interface DrawnPlace {
  readonly element: DrawnBox['element']
  readonly place: PlaceOnCanvas
  readonly rests: boolean
}

const drawn = new WeakMap<GpuHost, readonly DrawnPlace[]>()

function isPastBand(host: GpuHost, rect: DOMRect): boolean {
  const internal = hostInternals.get(host)
  return internal !== undefined && isPastResidencyBand(rect, internal.overscan)
}

export function recordDrawnPlaces(host: GpuHost, boxes: readonly DrawnBox[]): void {
  drawn.set(host, boxes.flatMap(({ element, rect, rests = false }) =>
    (rect ? [{ element, place: placeOnCanvas(rect, host.viewport), rests }] : [])))
}

/** Whether a page box stands elsewhere on the canvas than in the last frame, or came back into the residency band. */
export function drawnPlacesMoved(host: GpuHost): boolean {
  return (drawn.get(host) ?? []).some(({ element, place, rests }) => {
    const rect = element()?.getBoundingClientRect()
    if (!rect) return false
    const cameBack = rests && !isPastBand(host, rect)
    return cameBack || !samePlace(place, placeOnCanvas(rect, host.viewport))
  })
}
