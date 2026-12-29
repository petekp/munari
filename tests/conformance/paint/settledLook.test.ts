// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, it } from 'vitest'
import { createRasterizedSource, trackPointerPlace } from '@munari/core'
import { deferredRaster as deferred, PAST_THE_GAP_MS, handCranked, installRasterContext } from './captureEngineHarnesses'
import { realPointer } from '../pointer/forwardFixture'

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

it('captures the press of a finger that rests, and nothing of a swipe', async () => {
  const { calls, rasterize } = deferred()
  const source = createRasterizedSource(rasterize, 'test', '<div><button></button></div>', 100, 50, {}, time.clock)
  const stopTracking = trackPointerPlace()
  await drain()
  resolve(calls[0])
  await drain()
  time.pass(PAST_THE_GAP_MS)
  const button = buttonIn(source.element)
  const finger = { pointerId: 5, pointerType: 'touch', at: 0 }
  const press = async () => {
    realPointer('pointerdown', finger)
    button.setAttribute('data-hover', '')
    button.setAttribute('data-active', '')
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 5, pointerType: 'touch' }))
    await drain()
  }
  const lift = async () => {
    realPointer('pointerup', { ...finger, x: 40 })
    button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 5, pointerType: 'touch' }))
    button.removeAttribute('data-active')
    button.removeAttribute('data-hover')
    await settle()
  }

  await press()
  realPointer('pointermove', { ...finger, x: 40 })
  time.pass(PAST_THE_GAP_MS)
  await drain()
  expect(calls).toHaveLength(1)
  await lift()
  time.pass(PAST_THE_GAP_MS)
  await drain()
  expect(calls).toHaveLength(1)

  await press()
  expect(calls).toHaveLength(1)
  time.pass(100)
  await drain()
  expect(calls).toHaveLength(2)

  stopTracking()
  source.dispose()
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
