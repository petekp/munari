// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { cameraDistance, screenToPlane } from '@petepetrash/munari/gpu'
import { Vec3 } from './flightMath'
import { createHeldFlight, resetReleaseSample, sampleRelease } from './flightDriver'

const VIEWPORT = { left: 0, top: 0, width: 1280, height: 720, cameraZ: cameraDistance(720, 42) }

function move(x: number, y: number, timeStamp: number): PointerEvent {
  const event = new PointerEvent('pointermove', { clientX: x, clientY: y, pointerId: 1 })
  Object.defineProperty(event, 'timeStamp', { value: timeStamp })
  return event
}

function velocityX(fromX: number, toX: number, seconds: number): number {
  const from = screenToPlane(fromX, 120, VIEWPORT, 0, new Vec3())
  const to = screenToPlane(toX, 120, VIEWPORT, 0, new Vec3())
  return (to.x - from.x) / seconds
}

describe('release velocity after the hand takes hold again', () => {
  it('measures the first move from the trusted press', () => {
    const flight = createHeldFlight('card-1', new DOMRect(100, 100, 240, 150), 150, 120, 1000, VIEWPORT)
    resetReleaseSample(flight, { x: 150, y: 120, at: 2000 })
    sampleRelease(flight, move(170, 120, 2016), VIEWPORT)
    expect(flight.releaseVel.x).toBeCloseTo(velocityX(150, 170, 0.016), 6)
  })

  it('without a trusted press, starts from the first trusted sample, whatever its time', () => {
    const flight = createHeldFlight('card-1', new DOMRect(100, 100, 240, 150), 150, 120, 1000, VIEWPORT)
    resetReleaseSample(flight, null)
    sampleRelease(flight, move(155, 120, 900), VIEWPORT)
    expect(flight.releaseVel.length()).toBe(0)

    sampleRelease(flight, move(165, 120, 916), VIEWPORT)
    expect(flight.releaseVel.x).toBeCloseTo(velocityX(155, 165, 0.016), 6)
    expect(flight.releaseVel.y).toBeCloseTo(0, 6)
  })
})
