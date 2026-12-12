// Gravity world — the overlay canvas's frustum, bounds and physics step for
// the words pulled into it, in canvas coordinates with y down.

import { useLayoutEffect } from 'react'
import { useThree } from '@react-three/fiber'
import { useCanvasFrame } from '@petepetrash/munari'
import { boundsFromViewport, clampToBounds, settleInstant, stepWorld, type GravityBody } from './gravityLaw'

export interface WordFlight {
  body: GravityBody
  width: number
  height: number
  presented: boolean
  returning: boolean
  /** The body is in client coordinates: the word was pulled before the
   *  overlay canvas mounted, so its origin was not known yet. */
  clientSpace: boolean
}
export interface GravitySceneState {
  flights: Map<number, WordFlight>
  wake: () => void
  held: number | null
  reduced: boolean
}

export function GravityWorld({ state }: { state: GravitySceneState }) {
  const invalidate = useThree(root => root.invalidate)
  const camera = useThree(root => root.camera)
  const canvas = useThree(root => root.gl.domElement)
  const size = useThree(root => root.size)
  // Layout effects, so the first frame R3F draws after the canvas mounts
  // already has its frustum, bounds and the words pulled before it mounted
  // out of client coordinates.
  useLayoutEffect(() => {
    state.wake = invalidate
    return () => { state.wake = () => {} }
  }, [state, invalidate])
  useLayoutEffect(() => {
    const rect = canvas.getBoundingClientRect()
    for (const flight of state.flights.values()) {
      if (!flight.clientSpace) continue
      flight.body.x -= rect.left; flight.body.y -= rect.top
      flight.clientSpace = false
      if (state.reduced) settleInstant(flight.body, boundsFromViewport(rect.width, rect.height), [...state.flights.values()].filter(other => other !== flight).map(other => other.body))
    }
  }, [state, canvas])
  useLayoutEffect(() => {
    if ('isOrthographicCamera' in camera) {
      Object.assign(camera, { left: 0, right: size.width, top: 0, bottom: size.height })
      camera.updateProjectionMatrix()
    }
    clampToBounds([...state.flights.values()].map(flight => flight.body), boundsFromViewport(size.width, size.height))
    invalidate()
  }, [camera, size, state, invalidate])
  useCanvasFrame((_, dt) => {
    const bodies = [...state.flights.values()].filter(flight => flight.presented && !flight.returning).map(flight => flight.body)
    if (!state.reduced) stepWorld(bodies, boundsFromViewport(size.width, size.height), dt)
    if (bodies.some(body => !body.asleep)) invalidate()
  }, -2)
  return null
}
