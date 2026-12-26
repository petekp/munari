// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { rideTransform, slotMagnification } from './surfaceRideBox'

const page = new DOMMatrix()
const button = { x: 20.5, y: 10, width: 162.34, height: 36 }

it('draws a size rounded up to a whole CSS px unscaled, from the corner of its slot', () => {
  const ride = new DOMMatrix(rideTransform({
    space: page, slot: button, size: [163, 36], density: [2, 2], texels: [326, 72], dpr: 2, view: [800, 600],
  }))
  expect(ride.a).toBeCloseTo(1, 9)
  expect(ride.d).toBeCloseTo(1, 9)
  expect(ride.e).toBeCloseTo(20.5, 9)
  expect(ride.f).toBeCloseTo(10, 9)
})

it('asks for no other store over a rounded size, and for one where the page magnifies it', () => {
  expect(slotMagnification(page, button, [163, 36])).toEqual([1, 1])
  const zoomed = new DOMMatrix([1.5, 0, 0, 1.5, 0, 0])
  const [x, y] = slotMagnification(zoomed, button, [163, 36])
  expect(x).toBeCloseTo(1.5, 9)
  expect(y).toBeCloseTo(1.5, 9)
  expect(slotMagnification(page, button, [81, 36])[0]).toBeCloseTo(162.34 / 81, 9)
})
