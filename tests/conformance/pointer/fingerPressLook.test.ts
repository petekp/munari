// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACTIVE_ATTR, createNativePointerRig, forwardPointer, nativeRideStyle, trackPointerPlace } from '@munari/core'
import { TRIGGER_BOX, installForwardFixture, pointerSample, realPointer, realScroll, root, trigger, uvOf } from './forwardFixture'

installForwardFixture()

const RESTED_MS = 100
const FINGER = { pointerId: 7, pointerType: 'touch', button: 0, bubbles: true }

type Move = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel'
const RELAYED = { pointerdown: 'down', pointermove: 'move', pointerup: 'up', pointercancel: 'cancel' } as const

let at = 0
let stopTracking = () => {}
let park = () => {}

const pass = (ms: number) => {
  at += ms
  vi.advanceTimersByTime(ms)
}
const isShown = () => trigger.hasAttribute(ACTIVE_ATTR) && root.hasAttribute(ACTIVE_ATTR)

const routes = {
  relay: {
    start: () => {},
    send(type: Move, x = 0) {
      realPointer(type, { ...FINGER, at, x })
      const { u, v } = uvOf(...TRIGGER_BOX)
      forwardPointer(root, u, v, RELAYED[type], pointerSample({ pointerId: 7, pointerType: 'touch' }))
    },
  },
  native: {
    start() {
      const host = document.createElement('canvas')
      document.body.append(host)
      host.append(root)
      const rig = createNativePointerRig(host, root, document.createElement('canvas'))
      rig.ride(nativeRideStyle('none', 1))
      park = rig.park
    },
    send(type: Move, x = 0) {
      realPointer(type, { ...FINGER, at, x, on: trigger })
    },
  },
}

beforeEach(() => {
  vi.useFakeTimers()
  at = 0
  stopTracking = trackPointerPlace()
})
afterEach(() => {
  park()
  park = () => {}
  stopTracking()
  vi.useRealTimers()
})

describe.each(['relay', 'native'] as const)('the pressed look of a finger on the %s route', (name) => {
  const { start, send } = routes[name]
  beforeEach(start)

  it('shows once the finger rests, until it lifts', () => {
    send('pointerdown')
    pass(RESTED_MS - 1)
    expect(isShown()).toBe(false)
    pass(1)
    expect(isShown()).toBe(true)
    pass(1000)
    expect(isShown()).toBe(true)
    send('pointerup')
    pass(50)
    expect(isShown()).toBe(false)
  })

  it.each(['pointermove', 'pointercancel'] as const)('ends at a %s that takes the finger off, and does not come back', (type) => {
    send('pointerdown')
    pass(RESTED_MS)
    expect(isShown()).toBe(true)
    send(type, 40)
    expect(isShown()).toBe(false)
    pass(RESTED_MS)
    expect(isShown()).toBe(false)
  })

  it('never shows for a scroll that starts on the button', () => {
    send('pointerdown')
    pass(20)
    send('pointercancel')
    expect(isShown()).toBe(false)
    pass(1000)
    expect(isShown()).toBe(false)
  })

  it('shows a tap at its release, long enough to see', () => {
    send('pointerdown')
    pass(40)
    send('pointerup')
    expect(isShown()).toBe(true)
    pass(130)
    expect(isShown()).toBe(true)
    pass(50)
    expect(isShown()).toBe(false)
  })

  it('shows nothing for a touch that only stopped a scroll', () => {
    realScroll('scroll', -20)
    send('pointerdown')
    pass(40)
    send('pointerup')
    expect(isShown()).toBe(false)
  })
})
