// Airborne cards — every card the scene draws, each with its own flight.
//
// Any number of cards can be in the air at once: one in each hand, others
// landing or crumpling. Until 2026-12-15 the board held a single flight, so a
// press on another card during a landing (about 0.65 s) or a crumple (1 to
// 2.4 s) did nothing.
//
// The order of touch stacks them. Two cards at one altitude draw in the order
// their Surfaces registered (decisions.md #102), so the card the hand touched
// last flies a step higher, by STACK_STEP_Z for each card below it.
//
// This module owns which cards are airborne, the React state each renders
// from and their stacking. Flight.tsx owns the board and decides when a
// flight starts and what its end does to the board.

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { SurfacePresentation } from '@petepetrash/munari/gpu'
import { STACK_STEP_Z, type Flight } from './flightDriver'

/** What an airborne card renders from. */
export interface AirborneView {
  /** The card asks the scene to draw it; false once its flight asks to land. */
  readonly inScene: boolean
  /** Who draws the card now, as its Surface reports it. */
  readonly presented: SurfacePresentation
  /** The card flies at cruise altitude, where its texture uses altitude density. */
  readonly atAltitude: boolean
  readonly dragging: boolean
}

export interface AirborneCards {
  readonly flights: ReadonlyMap<string, Flight>
  readonly views: Readonly<Record<string, AirborneView>>
  /** The views as last rendered, for listeners that outlive a render. */
  readonly viewsNow: () => Readonly<Record<string, AirborneView>>
  /** The card the hand touched last, while any card is airborne. */
  readonly top: string | null
  readonly lift: (flight: Flight) => void
  /** The hand touched an airborne card again: it moves to the top of the stack. */
  readonly touch: (id: string) => void
  readonly patch: (id: string, change: Partial<AirborneView>) => void
  /** The card asks the page for its slot; its flight ends once the page shows it. */
  readonly land: (id: string) => void
  readonly remove: (id: string) => void
}

export function useAirborneCards(): AirborneCards {
  const flights = useMemo(() => new Map<string, Flight>(), [])
  const order = useRef<string[]>([])
  const [views, setViews] = useState<Record<string, AirborneView>>({})
  const [top, setTop] = useState<string | null>(null)
  const viewsRef = useRef(views)
  useLayoutEffect(() => {
    viewsRef.current = views
  }, [views])

  const restack = useCallback(() => {
    order.current.forEach((id, rank) => {
      const flight = flights.get(id)
      if (flight) flight.stackZ = rank * STACK_STEP_Z
    })
    setTop(order.current.at(-1) ?? null)
  }, [flights])

  const touch = useCallback((id: string) => {
    order.current = [...order.current.filter((other) => other !== id), id]
    restack()
  }, [restack])

  const lift = useCallback((flight: Flight) => {
    flights.set(flight.id, flight)
    setViews((prev) => ({
      ...prev,
      [flight.id]: { inScene: true, presented: prev[flight.id]?.presented ?? 'page', atAltitude: false, dragging: flight.mode === 'held' },
    }))
    touch(flight.id)
  }, [flights, touch])

  const patch = useCallback((id: string, change: Partial<AirborneView>) => {
    setViews((prev) => {
      const view = prev[id]
      if (!view) return prev
      const next = { ...view, ...change }
      const same = next.inScene === view.inScene && next.presented === view.presented && next.atAltitude === view.atAltitude && next.dragging === view.dragging
      return same ? prev : { ...prev, [id]: next }
    })
  }, [])

  const land = useCallback((id: string) => {
    const flight = flights.get(id)
    if (flight) flight.ending = true
    patch(id, { inScene: false })
  }, [flights, patch])

  const remove = useCallback((id: string) => {
    flights.delete(id)
    order.current = order.current.filter((other) => other !== id)
    restack()
    setViews((prev) => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [flights, restack])

  const viewsNow = useCallback(() => viewsRef.current, [])

  return { flights, views, viewsNow, top, lift, touch, patch, land, remove }
}
