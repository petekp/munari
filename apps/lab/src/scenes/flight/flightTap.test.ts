// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { attach, detachGestures, makeFlight, moves, pointer } from './flightGesturesFixture'

afterEach(detachGestures)

describe('a tap is told from a hold by how long the hand was down', () => {
  it('a quick tap floats the card when a busy page hears its release late', () => {
    const downAt = performance.now() - 400
    const flight = { current: makeFlight({ downAt }) }
    attach(flight)
    const release = pointer('pointerup', 369, 284, true)
    Object.defineProperty(release, 'timeStamp', { value: downAt + 50 })
    window.dispatchEvent(release)
    expect(flight.current.mode).toBe('float')
  })

  it('a slow release within the tap distance sends the card home without a drop', () => {
    const flight = { current: makeFlight({ downAt: performance.now() - 400 }) }
    const calls = attach(flight, { drops: true })
    window.dispatchEvent(pointer('pointerup', 364, 286, true))
    expect(flight.current.mode).toBe('home')
    expect(moves(calls)).toEqual([])
  })
})
