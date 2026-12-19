// The anchor transaction, on the presenter's side.
//
// The law: anchored objects stand on the anchors of the last paint drawn on
// this geometry that was not `unmeasured`, and on nothing else. Every paint carries
// what it read of the DOM (surfaceAnchors.ts): the boxes, `unmeasured` when it
// could not place them, as under the tilted pose the native route gives a
// riding host, or `invalid` when the content yields no set. Children declare
// which keys they need; this scope commits the last drawn paint that was not
// `unmeasured` while it holds all of them, and nothing while it lacks one or
// reads `invalid`. An unmeasured paint replaces nothing, so during a resize
// on a tilted Surface the anchored objects hold still on boxes a newer drawn
// paint has moved. Invalid content clears them, flat or tilted, so the fault
// shows (decisions.md #136).
//
// The fault, 2026-08-15: anchors were read per child, each on whatever
// paint had last landed. During a resize the panel's screws came from one
// paint and its knobs from the next, so every control was plausibly placed
// and the two that moved were the ones being dragged. Nothing logged, and
// the picture is not readable as wrong.
//
// The fault, 2026-12-19: a drawn paint with no set cleared the committed
// receipt, so every `Surface.Anchor` on a tilted riding Surface unmounted its
// children on each repaint until a paint was read flat. probe:api-regressions
// anchor-tilt lost the set in 8 of 10 frames sampled while the content
// resized under a tilt (M2, Chrome 159). The fix that followed held the last
// set on every paint with no set, so content that named a key twice kept the
// last good boxes with nothing showing it was wrong.
//
// Ownership: this module owns the required set and the commit rule. The
// presenter owns which paint is drawn and tells it here; the anchor
// components own only their own subscription.

import { createContext, use, useMemo, useRef } from 'react'
import type { DomPaintReceipt } from '@munari/core'

export interface SurfaceAnchorScope {
  /** Declare a key the transaction must contain. The return forgets it. */
  require(name: string): () => void
  /** The last drawn paint that was not `unmeasured`, while it measured every required anchor; otherwise null. */
  paint(): DomPaintReceipt | null
  subscribe(listener: () => void): () => void
  /** The presenter drew this paint. */
  noteDrawn(paint: DomPaintReceipt | null): void
}

export const SurfaceAnchorContext = createContext<SurfaceAnchorScope | null>(null)

export function useSurfaceAnchorScope(): SurfaceAnchorScope {
  const required = useRef(new Map<string, number>())
  const drawn = useRef<DomPaintReceipt | null>(null)
  const deciding = useRef<DomPaintReceipt | null>(null)
  const committed = useRef<DomPaintReceipt | null>(null)
  const listeners = useRef(new Set<() => void>())

  return useMemo<SurfaceAnchorScope>(() => {
    const commit = () => {
      const paint = deciding.current
      const reading = paint?.anchors
      const complete = reading?.status === 'measured' &&
        Array.from(required.current.keys()).every((key) => Object.hasOwn(reading.boxes, key))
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
        const holdsLastSet = paint !== null && paint.anchors.status === 'unmeasured'
          && paint.frame.sourceId === deciding.current?.frame.sourceId
        if (!holdsLastSet) deciding.current = paint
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
