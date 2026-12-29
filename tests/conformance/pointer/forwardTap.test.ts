// @vitest-environment happy-dom — happy-dom is a root devDependency (package.json)

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { forwardPointer, trackPointerPlace } from '@munari/core'
import { SIBLING_BOX, TRIGGER_BOX, box, installForwardFixture, pointerSample, realClick, realPointer, realScroll, root, sibling, trigger, trusted, uvOf } from './forwardFixture'

installForwardFixture()

const TAPPED = ['pointerup', 'mousedown', 'focus', 'mouseup', 'click', 'dblclick'] as const

interface Tap {
  on?: readonly [number, number, number, number]
  pointerId?: number
  at?: number
  clientX?: number
}

let heard: string[]
let stop: () => void

function tap({ on = TRIGGER_BOX, pointerId = 7, at = 0, clientX = 0 }: Tap = {}) {
  const sample = pointerSample({ pointerId, pointerType: 'touch' })
  const { u, v } = uvOf(...on)
  const real = { pointerId, pointerType: 'touch', button: 0, clientX }
  realPointer('pointerdown', { ...real, at })
  forwardPointer(root, u, v, 'down', sample)
  realPointer('pointerup', { ...real, at: at + 50 })
  forwardPointer(root, u, v, 'up', sample)
}
const clicksOn = (target: Element) => {
  const clicks = { count: 0 }
  target.addEventListener('click', () => { clicks.count++ })
  return clicks
}

beforeEach(() => {
  heard = []
  stop = trackPointerPlace()
  realPointer('pointerdown', { at: -10_000, x: -500 })
  for (const type of TAPPED) trigger.addEventListener(type, () => heard.push(type))
})
afterEach(() => stop())

describe('the hover of a finger that lifted', () => {
  const pressAndLift = (slidTo: number) => {
    const { u, v } = uvOf(...TRIGGER_BOX)
    const real = { pointerId: 7, pointerType: 'touch', button: 0 }
    realPointer('pointerdown', { ...real, at: 0 })
    forwardPointer(root, u, v, 'down', pointerSample({ pointerId: 7, pointerType: 'touch' }))
    realPointer('pointerup', { ...real, at: 50, x: slidTo })
    forwardPointer(root, u, v, 'up', pointerSample({ pointerId: 7, pointerType: 'touch' }))
    forwardPointer(root, u, v, 'move', pointerSample({ pointerId: 7, pointerType: 'touch', buttons: 0 }))
  }

  it('stays after a tap, and ends after a swipe', () => {
    pressAndLift(0)
    expect(trigger.hasAttribute('data-hover')).toBe(true)
    pressAndLift(40)
    expect(trigger.hasAttribute('data-hover')).toBe(false)
  })
})

describe('a real tap that landed during a scroll', () => {
  beforeEach(() => realScroll('scroll', -20))

  it('sends its mouse events, focus and click inside the click the browser sends', () => {
    tap()
    expect(heard).toEqual(['pointerup'])
    expect(document.activeElement).not.toBe(trigger)

    realClick({ pointerId: 7 })
    expect(heard).toEqual(['pointerup', 'mousedown', 'focus', 'mouseup', 'click'])
    expect(document.activeElement).toBe(trigger)
  })

  it('presses nothing when the browser sends no click, and the next tap presses once', () => {
    const swallowed = clicksOn(trigger)
    const next = clicksOn(sibling)
    tap({ pointerId: 7 })
    tap({ pointerId: 8, on: SIBLING_BOX, at: 900 })
    realClick({ pointerId: 8 })

    expect([swallowed.count, next.count]).toEqual([0, 1])
  })

  it('sends a tap that lands after the scroll has ended at its release', () => {
    const next = clicksOn(sibling)
    tap({ pointerId: 7 })
    realScroll('scrollend', 60)
    tap({ pointerId: 8, on: SIBLING_BOX, at: 100 })

    expect(next.count).toBe(1)
  })

  it('presses two buttons tapped before the first click arrives', () => {
    const first = clicksOn(trigger)
    const second = clicksOn(sibling)
    tap({ pointerId: 7 })
    tap({ pointerId: 8, on: SIBLING_BOX, at: 60, clientX: 100 })
    realClick({ pointerId: 7 })
    realClick({ pointerId: 8, clientX: 100 })

    expect([first.count, second.count]).toEqual([1, 1])
  })

  it('double clicks when the second click carries another pointer, as on iOS', () => {
    tap({ pointerId: 7 })
    realClick({ pointerId: 7 })
    realScroll('scroll', 190)
    tap({ pointerId: 8, at: 200 })
    heard = []
    realClick({ pointerId: 1, pointerType: 'mouse', detail: 2 })

    expect(heard).toEqual(['mousedown', 'mouseup', 'click', 'dblclick'])
  })

  it('presses at a click that names no pointer, as in older Safari', () => {
    tap()
    document.body.dispatchEvent(trusted(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })))

    expect(heard).toEqual(['pointerup', 'mousedown', 'focus', 'mouseup', 'click'])
  })

  it('presses the element that is under the finger when the click arrives', () => {
    const pressed = clicksOn(trigger)
    const moved = clicksOn(sibling)
    tap()
    box(trigger, 20, 300, 120, 340)
    box(sibling, ...TRIGGER_BOX)
    realClick({ pointerId: 7 })

    expect([pressed.count, moved.count]).toEqual([0, 1])
  })
})

describe('a real tap with no scroll running', () => {
  const scroller = document.createElement('div')
  it.each<[string, () => void]>([
    ['nothing scrolled', () => {}],
    ['the scroll ended', () => {
      realScroll('scroll', -20)
      realScroll('scrollend', -10)
    }],
    ['a scroller stopped sending events long before', () => realScroll('scroll', -1000)],
  ])('sends everything at the release: %s', (_, scroll) => {
    scroll()
    tap()
    expect(heard).toEqual(['pointerup', 'mousedown', 'focus', 'mouseup', 'click'])

    realClick({ pointerId: 7 })
    expect(heard.filter((type) => type === 'click')).toEqual(['click'])
  })

  it('waits while one scroller still runs after another has ended', () => {
    root.append(scroller)
    realScroll('scroll', -20)
    realScroll('scroll', -20, scroller)
    realScroll('scrollend', -10, scroller)
    tap()
    expect(heard).toEqual(['pointerup'])
  })
})

describe('a click that is not the waiting tap\'s', () => {
  beforeEach(() => realScroll('scroll', -20))

  it.each([
    ['a mouse pressed beside it afterwards', () => {
      realPointer('pointerdown', { at: 900, pointerId: 1 })
      realPointer('pointerup', { at: 950, pointerId: 1 })
      realClick({ pointerId: 1, pointerType: 'mouse' })
    }],
    ['another finger tapped the page beside it', () => {
      realPointer('pointerdown', { at: 900, pointerId: 9, pointerType: 'touch' })
      realPointer('pointerup', { at: 950, pointerId: 9, pointerType: 'touch' })
      realClick({ pointerId: 9 })
    }],
    ['another finger tapped beside it, and its click names no pointer', () => {
      realPointer('pointerdown', { at: 900, pointerId: 9, pointerType: 'touch' })
      realPointer('pointerup', { at: 950, pointerId: 9, pointerType: 'touch' })
      document.body.dispatchEvent(trusted(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })))
    }],
    ['another finger tapped beside it, and its click names a pointer of its own', () => {
      realPointer('pointerdown', { at: 900, pointerId: 9, pointerType: 'touch' })
      realPointer('pointerup', { at: 950, pointerId: 9, pointerType: 'touch' })
      realClick({ pointerId: 1 })
    }],
    ['a key pressed a button beside it', () => realClick({ pointerId: -1, pointerType: '', detail: 0 })],
    ['a click landed elsewhere', () => realClick({ pointerId: 1, clientX: 40 })],
  ])('presses nothing: %s', (_, click) => {
    const clicks = clicksOn(trigger)
    tap()
    click()

    expect(clicks.count).toBe(0)
  })
})

it('stops the browser\'s click on content that has just heard the same one, and leaves the next', () => {
  realScroll('scroll', -20)
  const clicks = clicksOn(trigger)
  tap()
  const answered = realClick({ on: trigger, pointerId: 7 })
  expect(answered.defaultPrevented).toBe(true)
  expect(clicks.count).toBe(1)

  realClick({ on: trigger, pointerId: 8 })
  expect(clicks.count).toBe(2)
})

it('presses nothing in content that has unmounted', () => {
  realScroll('scroll', -20)
  const clicks = clicksOn(trigger)
  tap()
  root.remove()
  realClick({ pointerId: 7 })

  expect(clicks.count).toBe(0)
})
