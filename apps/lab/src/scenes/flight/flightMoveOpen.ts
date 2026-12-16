// A deferred Move — the Move panel's request to open, held until airborne cards land.
//
// A Move takes its own card home and lands every floating card, then opens
// once each card coming down has landed and each crumpling card has left the
// board, so no slot moves under the open panel. The latest Move asked for is the one that opens, and a Move whose
// card is deleted while it waits never opens.
//
// This module owns the waiting request. Flight.tsx owns the flights and how
// a card is sent home.

import { useCallback, useLayoutEffect, useRef } from 'react'
import type { AirborneView } from './flightAirborne'
import type { MoveOpenRequest } from './FlightCardBody'
import type { Flight } from './flightDriver'

interface WaitingMove {
  readonly id: string
  readonly request: MoveOpenRequest
  readonly landing: readonly string[]
}

export function useDeferredMove(
  flights: ReadonlyMap<string, Flight>,
  airborne: Readonly<Record<string, AirborneView>>,
  sendHome: (flight: Flight) => void,
) {
  const waiting = useRef<WaitingMove | null>(null)

  useLayoutEffect(() => {
    const move = waiting.current
    if (!move || move.landing.some((id) => id in airborne)) return
    waiting.current = null
    move.request.open()
  }, [airborne])

  /** Drops the waiting Move: any, or only the one asked for by `id`. */
  const cancelMove = useCallback((id?: string) => {
    const move = waiting.current
    if (!move || (id !== undefined && move.id !== id)) return
    waiting.current = null
    move.request.cancel()
  }, [])

  const openMove = (id: string, request: MoveOpenRequest): 'open' | 'deferred' | 'blocked' => {
    const own = flights.get(id)
    if (own?.mode === 'crumple' || own?.deleting) return 'blocked'
    cancelMove()
    const landing = [...flights.values()].filter((f) => f === own || f.mode === 'float' || f.mode === 'home')
    const leaving = [...flights.values()].filter((f) => f.mode === 'crumple')
    if (!landing.length && !leaving.length) return 'open'
    landing.forEach(sendHome)
    waiting.current = { id, request, landing: [...landing, ...leaving].map((f) => f.id) }
    return 'deferred'
  }

  return { openMove, cancelMove }
}
