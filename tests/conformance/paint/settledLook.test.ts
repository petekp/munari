// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRasterizedSource, forwardPointer, trackPointerPlace } from '@munari/core'
import { deferredRaster as deferred, PAST_THE_GAP_MS, handCranked, installRasterContext } from './captureEngineHarnesses'
import { box, pointerSample, realPointer } from '../pointer/forwardFixture'

let time = handCranked()
let restoreContext = () => {}
beforeEach(() => {
  time = handCranked()
  restoreContext = installRasterContext()
})
afterEach(() => {
  restoreContext()
  document.body.replaceChildren()
})

const resolve = (call: { resolve(): void } | undefined) => {
  if (!call) throw new Error('The source asked for no such picture')
  call.resolve()
}

const buttonIn = (element: HTMLElement) => {
  const button = element.querySelector('button')
  if (!button) throw new Error('The source holds no button')
  return button
}

const drain = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

const settle = async () => {
  await drain()
  time.pass(PAST_THE_GAP_MS)
  await drain()
}

it('captures a hover only once it settles, and a crossing not at all', async () => {
  const { calls, rasterize } = deferred()
  const source = createRasterizedSource(rasterize, 'test', '<div><button></button></div>', 100, 50, {}, time.clock)
  await drain()
  resolve(calls[0])
  await drain()
  time.pass(PAST_THE_GAP_MS)
  const button = buttonIn(source.element)

  button.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
  button.setAttribute('data-hover', '')
  time.pass(60)
  button.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }))
  button.removeAttribute('data-hover')
  await settle()
  expect(calls).toHaveLength(1)

  button.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
  button.setAttribute('data-hover', '')
  await drain()
  time.pass(99)
  await drain()
  expect(calls).toHaveLength(1)
  time.pass(1)
  await drain()
  expect(calls).toHaveLength(2)
  resolve(calls[1])
  await drain()

  time.pass(PAST_THE_GAP_MS)
  button.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }))
  button.removeAttribute('data-hover')
  button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  await drain()
  expect(calls).toHaveLength(3)
  source.dispose()
})

describe('a finger on content that is captured', () => {
  const finger = { pointerId: 5, pointerType: 'touch', button: 0 }
  let at = 0
  const pass = async (ms: number) => {
    at += ms
    vi.advanceTimersByTime(ms)
    time.pass(ms)
    await drain()
  }
  const start = async () => {
    const { calls, rasterize } = deferred()
    const source = createRasterizedSource(rasterize, 'test', '<div><button></button></div>', 100, 50, {}, time.clock)
    const stopTracking = trackPointerPlace()
    await drain()
    resolve(calls[0])
    await drain()
    await pass(PAST_THE_GAP_MS)
    const button = buttonIn(source.element)
    box(source.element, 0, 0, 100, 50)
    box(button, 0, 0, 100, 50)
    const send = async (type: 'down' | 'move' | 'up' | 'cancel', x = 0) => {
      realPointer(`pointer${type}`, { ...finger, at, x })
      forwardPointer(source.element, 0.5, 0.5, type, pointerSample({ pointerId: 5, pointerType: 'touch' }))
      await drain()
    }
    const isPressed = () => button.hasAttribute('data-active')
    const stop = () => {
      stopTracking()
      source.dispose()
    }
    return { calls, send, isPressed, stop }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    at = 0
  })
  afterEach(() => vi.useRealTimers())

  it('takes one picture of a tap, which shows until that picture is drawn', async () => {
    const { calls, send, isPressed, stop } = await start()
    await send('down')
    await pass(40)
    expect(calls).toHaveLength(1)
    await send('up')
    await pass(1)
    expect(calls).toHaveLength(2)
    await pass(400)
    expect(isPressed()).toBe(true)
    resolve(calls[1])
    await drain()
    await pass(20)
    expect(isPressed()).toBe(false)
    stop()
  })

  it('takes no picture of a swipe while the finger is down', async () => {
    const { calls, send, stop } = await start()
    await send('down')
    await pass(30)
    await send('move', 40)
    await pass(PAST_THE_GAP_MS)
    expect(calls).toHaveLength(1)
    stop()
  })

  it('takes away the press a finger slid off before it lifts', async () => {
    const { calls, send, stop } = await start()
    await send('down')
    await pass(100)
    expect(calls).toHaveLength(2)
    resolve(calls[1])
    await drain()
    await pass(PAST_THE_GAP_MS)
    await send('move', 40)
    await pass(100)
    expect(calls).toHaveLength(3)
    stop()
  })
})

it('captures a hover that a swipe elsewhere cleared, once the swipe ends', async () => {
  const { calls, rasterize } = deferred()
  const source = createRasterizedSource(rasterize, 'test', '<div><button data-hover></button></div>', 100, 50, {}, time.clock)
  const stopTracking = trackPointerPlace()
  await drain()
  resolve(calls[0])
  await drain()
  time.pass(PAST_THE_GAP_MS)
  const button = buttonIn(source.element)
  const finger = { pointerId: 6, pointerType: 'touch', at: 0 }

  realPointer('pointerdown', finger)
  button.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }))
  button.removeAttribute('data-hover')
  realPointer('pointermove', { ...finger, x: 40 })
  await settle()
  expect(calls).toHaveLength(1)

  realPointer('pointerup', { ...finger, x: 40 })
  await settle()
  expect(calls).toHaveLength(2)

  stopTracking()
  source.dispose()
})
