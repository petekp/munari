// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest'
import { relay, trackPointerPlace } from '@munari/core'
import { TAP_CLICK_WITHIN_MS } from '../tapWait'
import { watchContentPress, type ContentPress } from './surfaceContentPress'

let root: HTMLElement
let button: HTMLElement
let press: ContentPress
let released: Mock<() => void>
let stopPlace: () => void

function trusted<T extends Event>(event: T): T {
  Object.defineProperty(event, 'isTrusted', { value: true })
  return event
}
const sample = (type: string, init: PointerEventInit) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, ...init })
const real = (type: string, init: PointerEventInit) => {
  document.body.dispatchEvent(trusted(sample(type, { buttons: type === 'pointerup' ? 0 : 1, ...init })))
}

interface Press {
  pointerType?: string
  slidesTo?: number
  releasedOn?: Element
  scrolling?: boolean
}

function pressContent({ pointerType = 'touch', slidesTo = 0, releasedOn = button, scrolling = true }: Press = {}) {
  if (scrolling) document.dispatchEvent(trusted(new Event('scroll')))
  real('pointerdown', { pointerType })
  relay(button, sample('pointerdown', { pointerType, clientX: 900 }))
  if (slidesTo) real('pointermove', { pointerType, clientX: slidesTo })
  real('pointerup', { pointerType })
  relay(releasedOn, sample('pointerup', { pointerType, clientX: 900 }))
}

beforeEach(() => {
  vi.useFakeTimers()
  root = document.createElement('div')
  button = document.createElement('button')
  root.append(button, document.createElement('button'))
  document.body.append(root)
  released = vi.fn<() => void>()
  stopPlace = trackPointerPlace()
  press = watchContentPress(root, released)
})
afterEach(() => {
  press.stop()
  stopPlace()
  root.remove()
  vi.useRealTimers()
})

it('holds a landing for the click of a tap that landed during a scroll, and lets it go at that click', () => {
  pressContent()
  vi.advanceTimersByTime(300)
  expect(press.pressing()).toBe(true)

  document.body.dispatchEvent(trusted(sample('click', { pointerId: 1, detail: 1 })))
  expect(press.pressing()).toBe(false)
  vi.advanceTimersByTime(0)
  expect(released).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(TAP_CLICK_WITHIN_MS)
  expect(released).toHaveBeenCalledTimes(1)
})

it('stops waiting for a tap the browser swallowed', () => {
  pressContent()
  vi.advanceTimersByTime(TAP_CLICK_WITHIN_MS)
  expect(press.pressing()).toBe(false)
  expect(released).toHaveBeenCalledTimes(1)
})

it.each<[string, () => Press]>([
  ['a finger that slid away and came back', () => ({ slidesTo: 40 })],
  ['a finger that lifted off the element it pressed', () => ({ releasedOn: root.lastElementChild ?? root })],
  ['a mouse', () => ({ pointerType: 'mouse' })],
  ['a touch that landed with no scroll running', () => ({ scrolling: false })],
])('does not delay a landing for %s', (_, how) => {
  pressContent(how())
  vi.advanceTimersByTime(0)
  expect(press.pressing()).toBe(false)
  expect(released).toHaveBeenCalledTimes(1)
})
