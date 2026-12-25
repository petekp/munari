// ElementSurface — a /gpu Surface that draws a kept copy of an element where
// the page draws it. An exclusive one replaces the element while the scene
// draws: the element is hidden and inert from the scene's first qualified
// draw until the Surface lands, is lost or detaches, and gets back what it
// had. A non-exclusive one leaves the element on the page, visible and
// interactive.
//
// The law: the element places the Surface. Its client rect is read in the
// frame that draws, the copy's store lands on the device pixel grid, the
// element's box keeps its sub-pixel phase inside it, and the plane is the
// box rounded out to whole device pixels (decisions.md #123, #124). The Surface draws only while the canvas can draw the copy where the
// page draws the element; otherwise its status names why. The element's own
// chrome (radii, shadow, outline) sizes the store's pad, so its outer ink is
// drawn at the handoff.
//
// The fault: the lab's Selection scene wrote its prose twice, once on the
// page and once inside a manual Surface placed from a holder's rect in
// `onFrame`. The two trees could drift apart, and nothing put the second
// one on the page's pixel grid.
//
// Ownership: Surface.tsx runs the Surface, and elementSurfaceCopy.ts follows
// the element's copy into it.

import { useMemo, useRef, useState } from 'react'
import type { ElementCopyFollow } from '../primitives/elementCopyFollow'
import { useIsoLayoutEffect } from '../primitives/useIsoLayoutEffect'
import { useLatest } from '../primitives/useLatest'
import { startElementSurfaceCopy } from './elementSurfaceCopy'
import { useSurfaceView, type SurfaceCopyBinding } from './Surface'
import type { SurfaceProps } from './surfaceDom'

export type ElementSurfaceProps<TUniforms = Record<string, never>> = Omit<SurfaceProps<TUniforms>,
  'children' | 'target' | 'size' | 'pointerEvents' | 'pointerRoute' | 'liveFallback'> & {
  /**
   * The element to draw. While the scene draws the copy, the element keeps its
   * layout but is hidden, inert and out of the accessibility tree. It gets its
   * own state and focus back when the Surface lands. With `exclusive={false}`
   * it stays visible and keeps its input. A new element starts a new Surface.
   */
  readonly element: HTMLElement | null
  /** Subtrees left out of the copy, as a CSS selector. */
  readonly exclude?: string
}

const elementKeys = new WeakMap<HTMLElement, number>()
let elementSeq = 0

function keyOf(element: HTMLElement): number {
  const known = elementKeys.get(element)
  if (known !== undefined) return known
  elementSeq += 1
  elementKeys.set(element, elementSeq)
  return elementSeq
}

/**
 * Draws a copy of `element` in the scene, at the element's place on the page.
 * It takes a Surface's props except those about its own content. `refresh` says
 * which of the element's own changes the copy follows. The plane, and `size` in
 * `onFrame`, is the element's border box rounded out to whole device pixels.
 */
export function ElementSurface<TUniforms = Record<string, never>>({ element, exclusive = true, ...props }: ElementSurfaceProps<TUniforms>) {
  if (!element) return null
  return <ElementSurfaceView key={keyOf(element)} element={element} exclusive={exclusive} {...props} />
}

function ElementSurfaceView<TUniforms>({
  element, exclude, refresh = 'auto', refreshKey, ...props
}: ElementSurfaceProps<TUniforms> & { readonly element: HTMLElement }) {
  const [size, setSize] = useState<readonly [number, number]>([1, 1])
  const refreshMode = useLatest(refresh)
  const follow = useRef<ElementCopyFollow | null>(null)
  const copy = useMemo((): SurfaceCopyBinding => ({
    element,
    start: (surface, liveRoot, captureRoot) => startElementSurfaceCopy({
      surface, element, exclude, refresh: () => refreshMode.current, liveRoot, captureRoot, follow,
      onBox: (width, height) => setSize(current => (current[0] === width && current[1] === height ? current : [width, height])),
    }),
  }), [element, exclude, refreshMode])
  const shownRefreshKey = useRef(refreshKey)
  useIsoLayoutEffect(() => {
    if (Object.is(shownRefreshKey.current, refreshKey)) return
    shownRefreshKey.current = refreshKey
    follow.current?.refresh()
  }, [refreshKey])
  // Entering 'live' rebuilds the state the copy stopped following at.
  const wasLive = useRef(refresh === 'live')
  useIsoLayoutEffect(() => {
    if (refresh === 'live' && !wasLive.current) follow.current?.refresh()
    wasLive.current = refresh === 'live'
  }, [refresh])
  return useSurfaceView({ ...props, size, pointerEvents: 'none', refresh: 'manual' }, copy)
}
