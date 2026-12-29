// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { drawnPlacesMoved, recordDrawnPlaces } from './drawnPlaces'
import { getOrCreateGpuHost } from './host'

it('sees a page box that moves against the canvas, and not one that moves with it', () => {
  const host = getOrCreateGpuHost('drawn-places')
  let box = new DOMRect(20, 220, 80, 60)
  const element = document.createElement('div')
  element.getBoundingClientRect = () => box
  Object.assign(host.viewport, { left: 0, top: 200 })
  recordDrawnPlaces(host, [{ element: () => element, rect: box }])

  host.viewport.top = 150
  box = new DOMRect(20, 170, 80, 60)
  expect(drawnPlacesMoved(host)).toBe(false)

  box = new DOMRect(20, 220, 80, 60)
  expect(drawnPlacesMoved(host)).toBe(true)
})

it('sees a page box that comes back into the residency band with the canvas', () => {
  const host = getOrCreateGpuHost('drawn-places-return')
  let top = window.innerHeight + 1200
  const element = document.createElement('div')
  element.getBoundingClientRect = () => new DOMRect(20, top, 80, 60)
  host.viewport.top = top
  recordDrawnPlaces(host, [{ element: () => element, rect: element.getBoundingClientRect(), rests: true }])

  top -= 100
  host.viewport.top = top
  expect(drawnPlacesMoved(host)).toBe(false)

  top -= 200
  host.viewport.top = top
  expect(drawnPlacesMoved(host)).toBe(true)
})
