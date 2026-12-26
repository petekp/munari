// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { attachSurfaceLight, createSurfaceLight } from './surfaceLight'

function makeTrusted(ev: PointerEvent): PointerEvent {
  Object.defineProperty(ev, 'isTrusted', { value: true })
  return ev
}

describe('createSurfaceLight color', () => {
  it('redraws in a color set on the handle and returns to the default', () => {
    const light = createSurfaceLight()
    const rest = light.get().color
    let invalidations = 0
    const detach = attachSurfaceLight(light, () => {
      invalidations += 1
    })
    light.set({ color: '#3366ff' })
    expect(light.get().color).toBe('#3366ff')
    expect(invalidations).toBe(1)
    light.set({ color: undefined })
    expect(light.get().color).toBe(rest)
    expect(invalidations).toBe(2)
    detach()
  })
})

describe('createSurfaceLight pointer follow guard', () => {
  it('tracks trusted viewport pointermove and ignores synthetic/relayed events', () => {
    const light = createSurfaceLight({ follow: 'pointer' })
    let invalidations = 0
    const detach = attachSurfaceLight(light, () => {
      invalidations += 1
    })

    const realMove = makeTrusted(new PointerEvent('pointermove', { clientX: 640, clientY: 360, pointerType: 'mouse' }))
    window.dispatchEvent(realMove)
    expect(light.get().x).toBe(640)
    expect(light.get().y).toBe(360)
    const countAfterReal = invalidations
    expect(countAfterReal).toBeGreaterThan(0)

    const syntheticRelayed = new PointerEvent('pointermove', { clientX: 12, clientY: 8, pointerType: 'mouse' })
    window.dispatchEvent(syntheticRelayed)

    expect(light.get().x).toBe(640)
    expect(light.get().y).toBe(360)
    expect(invalidations).toBe(countAfterReal)

    detach()
  })
})
