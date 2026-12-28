// Drawn places — where each page box a frame read stood on the canvas.
//
// The law: a box that moves with the canvas needs no draw, and one that moves
// against it does. A card in a list that scrolls over the canvas is the second
// kind, and so is one fixed to the window inside a scrolling page. The scroll
// alone cannot tell them apart. The placement watch (scenePlacement.ts) sees
// it too, one frame late.
//
// Ownership: `gpuEngine.ts` records the places with each draw and asks after a
// scroll or a move of the canvas.

import { placeOnCanvas, samePlace, type PlaceOnCanvas } from '../primitives/surface/canvasScroll'
import type { GpuHost } from './host'

/** A page box a frame read: a Surface's slot, or the page copy that holds its place. */
export interface DrawnBox {
  readonly element: () => Element | null | undefined
  readonly rect: DOMRect | null
}

interface DrawnPlace {
  readonly element: DrawnBox['element']
  readonly place: PlaceOnCanvas
}

const drawn = new WeakMap<GpuHost, readonly DrawnPlace[]>()

export function recordDrawnPlaces(host: GpuHost, boxes: readonly DrawnBox[]): void {
  drawn.set(host, boxes.flatMap(({ element, rect }) => (rect ? [{ element, place: placeOnCanvas(rect, host.viewport) }] : [])))
}

/** Whether a page box stands elsewhere on the canvas than in the last frame. */
export function drawnPlacesMoved(host: GpuHost): boolean {
  return (drawn.get(host) ?? []).some(({ element, place }) => {
    const rect = element()?.getBoundingClientRect()
    return rect !== undefined && !samePlace(place, placeOnCanvas(rect, host.viewport))
  })
}
