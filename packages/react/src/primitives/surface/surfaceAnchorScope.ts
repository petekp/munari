// The anchor transaction, on the presenter's side.
//
// The law: anchored objects stand on the anchors of the paint drawn on this
// geometry, and on nothing else. Every paint carries the anchors it measured
// when it read the DOM (surfaceAnchors.ts). Children declare which keys they
// need; this scope commits the drawn paint when it holds all of them, and
// commits nothing while it does not.
//
// The fault, 2026-08-15: anchors were read per child, each on whatever
// paint had last landed. During a resize the panel's screws came from one
// paint and its knobs from the next, so every control was plausibly placed
// and the two that moved were the ones being dragged. Nothing logged, and
// the picture is not readable as wrong.
//
// Ownership: this module owns the required set and the commit rule. The
// presenter owns which paint is drawn and tells it here; the anchor
// components own only their own subscription.

import { createContext, use, useMemo, useRef } from 'react'
import type { DomPaintReceipt } from '@munari/core'

export interface SurfaceAnchorScope {
  /** Declare a key the transaction must contain. The return forgets it. */
  require(name: string): () => void
  /** The drawn paint, while it holds every required anchor; otherwise null. */
  paint(): DomPaintReceipt | null
  subscribe(listener: () => void): () => void
  /** The presenter drew this paint. */
  noteDrawn(paint: DomPaintReceipt | null): void
}

export const SurfaceAnchorContext = createContext<SurfaceAnchorScope | null>(null)

export function useSurfaceAnchorScope(): SurfaceAnchorScope {
  const required = useRef(new Map<string, number>())
  const drawn = useRef<DomPaintReceipt | null>(null)
  const committed = useRef<DomPaintReceipt | null>(null)
  const listeners = useRef(new Set<() => void>())

  return useMemo<SurfaceAnchorScope>(() => {
    const commit = () => {
      const paint = drawn.current
      const anchors = paint?.anchors
      const complete = anchors != null &&
        Array.from(required.current.keys()).every((key) => Object.hasOwn(anchors, key))
      const next = complete ? paint : null
      if (next === committed.current) return
      committed.current = next
      for (const listener of listeners.current) listener()
    }
    return {
      require(name) {
        const map = required.current
        map.set(name, (map.get(name) ?? 0) + 1)
        commit()
        return () => {
          const live = (map.get(name) ?? 1) - 1
          if (live <= 0) map.delete(name)
          else map.set(name, live)
          commit()
        }
      },
      paint: () => committed.current,
      subscribe(listener) {
        listeners.current.add(listener)
        return () => {
          listeners.current.delete(listener)
        }
      },
      noteDrawn(paint) {
        if (paint === drawn.current) return
        drawn.current = paint
        commit()
      },
    }
  }, [])
}

export function useSurfaceAnchorContext(component: string): SurfaceAnchorScope {
  const scope = use(SurfaceAnchorContext)
  if (!scope) {
    throw new Error(
      `munari: <${component}> must be rendered inside a <Surface.Mesh>. An anchor ` +
        'is a place on a presenter’s geometry, and outside one there is no ' +
        'geometry to stand on.',
    )
  }
  return scope
}
