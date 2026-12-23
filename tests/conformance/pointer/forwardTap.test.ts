// @vitest-environment happy-dom — happy-dom is a root devDependency (package.json)

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { forwardPointer, trackPointerPlace } from '@munari/core'
import { SIBLING_BOX, TRIGGER_BOX, box, installForwardFixture, pointerSample, realClick, realPointer, root, sibling, trigger, uvOf } from './forwardFixture'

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

describe('a real tap on Surface content', () => {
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
    tap({ pointerId: 8, at: 200 })
    heard = []
    realClick({ pointerId: 1, pointerType: 'mouse', detail: 2 })

    expect(heard).toEqual(['mousedown', 'mouseup', 'click', 'dblclick'])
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

  it('changes a select at the click', () => {
    const select = document.createElement('select')
    select.innerHTML = '<option>one</option><option>two</option>'
    root.append(select)
    box(select, 20, 320, 120, 360)
    tap({ on: [20, 320, 120, 360] })
    expect(select.selectedIndex).toBe(0)

    realClick({ pointerId: 7 })
    expect(select.selectedIndex).toBe(1)
  })
})

describe('a click that is not the waiting tap\'s', () => {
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
  const clicks = clicksOn(trigger)
  tap()
  const answered = realClick({ on: trigger, pointerId: 7 })
  expect(answered.defaultPrevented).toBe(true)
  expect(clicks.count).toBe(1)

  realClick({ on: trigger, pointerId: 8 })
  expect(clicks.count).toBe(2)
})

it('presses nothing in content that has unmounted', () => {
  const clicks = clicksOn(trigger)
  tap()
  root.remove()
  realClick({ pointerId: 7 })

  expect(clicks.count).toBe(0)
})
