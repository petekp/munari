// Hit area lookup — which renderer canvas an element takes the pointer for.
//
// The law: a page downloads only the code it uses. The page-side code of both
// bindings asks this before a renderer has loaded, so it imports nothing. The area
// itself (hitArea.ts) loads with the pointer gate.
//
// Ownership: hitArea.ts writes the map, and everything else reads it.

/** Marks the element, which has no other name in the page. */
export const HIT_AREA_ATTRIBUTE = 'data-munari-hit-area'

const areas = new WeakMap<Element, HTMLCanvasElement>()

export function noteHitArea(area: Element, canvas: HTMLCanvasElement): void {
  areas.set(area, canvas)
}

/** The renderer canvas that `element` is, or that it takes the pointer for. */
export function rendererCanvasOf(element: Element | null): HTMLCanvasElement | null {
  if (!element) return null
  return areas.get(element) ?? (element instanceof HTMLCanvasElement ? element : null)
}
