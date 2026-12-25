// @vitest-environment happy-dom — happy-dom is a root devDependency (package.json)

// A relayed press carries the count a real one carries (decisions.md #142). Each
// expectation is what Chrome 159 sent for the same presses on the page. The
// `press-count` case of probe:api-regressions repeats the comparison in Chrome.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { forwardPointer, trackPointerPlace } from '@munari/core'
import { SIBLING_BOX, TRIGGER_BOX, box, installForwardFixture, pointerSample, realPointer, root, sibling, trigger, uvOf } from './forwardFixture'

installForwardFixture()

const COUNTED = ['mousedown', 'mouseup', 'click', 'dblclick'] as const
const PARENT_BOX = [20, 20, 200, 60] as const
const LEFT_BOX = [20, 20, 110, 60] as const
const RIGHT_BOX = [110, 20, 200, 60] as const

interface Press {
  on?: readonly [number, number, number, number]
  releasedOn?: readonly [number, number, number, number]
  at?: number
  x?: number
  button?: number
  announcedBy?: 'pointerdown' | 'pointermove'
}

let heard: string[]
let stop: () => void

function press({ on = TRIGGER_BOX, releasedOn = on, at = 0, x = 0, button = 0, announcedBy = 'pointerdown' }: Press, pointerType = 'mouse') {
  const sample = pointerSample({ button, pointerType })
  const from = uvOf(...on)
  const to = uvOf(...releasedOn)
  realPointer('pointermove', { at, x, button: -1, buttons: 0, pointerType })
  realPointer(announcedBy, { at, x, button, buttons: 1, pointerType })
  forwardPointer(root, from.u, from.v, 'down', sample)
  realPointer('pointerup', { at: at + 50, x, button, pointerType })
  forwardPointer(root, to.u, to.v, 'up', sample)
}
const lastHeard = () => heard.filter((entry) => entry.startsWith('click') || entry.startsWith('dblclick')).slice(-2)

beforeEach(() => {
  heard = []
  stop = trackPointerPlace()
  // Longer ago than any limit, so no test continues the one before it.
  realPointer('pointerdown', { at: -10_000, x: -500 })
  trigger.id = 'trigger'
  sibling.id = 'sibling'
  for (const type of COUNTED) {
    root.addEventListener(type, ({ target, detail }) => {
      if (target instanceof Element) heard.push(`${type} ${detail} ${target.id}`)
    })
  }
})
afterEach(() => stop())

describe('the count of a relayed press', () => {
  it('goes up with each press, and only the second sends a dblclick, after its click', () => {
    for (const at of [0, 200, 400]) press({ at })

    expect(heard).toEqual([
      'mousedown 1 trigger', 'mouseup 1 trigger', 'click 1 trigger',
      'mousedown 2 trigger', 'mouseup 2 trigger', 'click 2 trigger', 'dblclick 2 trigger',
      'mousedown 3 trigger', 'mouseup 3 trigger', 'click 3 trigger',
    ])
  })

  it.each([
    ['too late', { at: 700 }],
    ['too far away', { at: 200, x: 12 }],
  ])('starts again for a press %s', (_, second) => {
    press({})
    press(second)

    expect(lastHeard()).toEqual(['click 1 trigger', 'click 1 trigger'])
  })

  it('goes on from a first press that Safari announces by pointermove', () => {
    press({ announcedBy: 'pointermove' })
    press({ at: 200 })

    expect(lastHeard()).toEqual(['click 2 trigger', 'dblclick 2 trigger'])
  })

  it('goes on when the second press lands on another element', () => {
    press({})
    press({ at: 200, on: SIBLING_BOX })

    expect(lastHeard()).toEqual(['click 2 sibling', 'dblclick 2 sibling'])
  })

  it('sends the dblclick where the click goes when the release is on another element', () => {
    const parent = document.createElement('div')
    const left = document.createElement('span')
    const right = document.createElement('span')
    parent.id = 'parent'
    parent.append(left, right)
    trigger.replaceWith(parent)
    box(parent, ...PARENT_BOX)
    box(left, ...LEFT_BOX)
    box(right, ...RIGHT_BOX)

    press({ on: LEFT_BOX })
    press({ at: 200, on: LEFT_BOX, releasedOn: RIGHT_BOX })

    expect(lastHeard()).toEqual(['click 2 parent', 'dblclick 2 parent'])
  })

  it.each(['pointerdown', 'mousedown', 'click'])('goes on when %s is prevented', (type) => {
    trigger.addEventListener(type, (event) => event.preventDefault())

    press({})
    press({ at: 200 })

    expect(lastHeard()).toEqual(['click 2 trigger', 'dblclick 2 trigger'])
  })

  it('counts a press on a disabled control, which hears nothing', () => {
    trigger.setAttribute('disabled', '')

    press({})
    press({ at: 200 })
    expect(heard).toEqual([])

    press({ at: 400, on: SIBLING_BOX })
    expect(heard).toEqual(['mousedown 3 sibling', 'mouseup 3 sibling', 'click 3 sibling'])
  })

  it('counts each mouse button apart, and sends no dblclick for the right one', () => {
    press({})
    press({ at: 100, button: 2 })
    press({ at: 200, button: 2 })

    expect(heard.slice(3)).toEqual(['mousedown 1 trigger', 'mouseup 1 trigger', 'mousedown 2 trigger', 'mouseup 2 trigger'])
  })

  it('counts taps from the last release, and starts again after three', () => {
    for (const at of [0, 440, 880, 1320]) press({ at }, 'touch')
    expect(heard.filter((entry) => entry.startsWith('mousedown'))).toEqual([1, 2, 3, 1].map((count) => `mousedown ${count} trigger`))

    press({ at: 1800 }, 'touch')
    expect(lastHeard()).toEqual(['click 1 trigger', 'click 1 trigger'])
  })

  it('goes on from a press the page heard before the Surface lifted', () => {
    realPointer('pointerdown', { at: 0 })
    realPointer('pointerup', { at: 50 })
    press({ at: 200 })

    expect(lastHeard()).toEqual(['click 2 trigger', 'dblclick 2 trigger'])
  })

  it('starts again after a finger slides away and comes back', () => {
    realPointer('pointerdown', { at: 0, pointerType: 'touch' })
    realPointer('pointermove', { at: 10, x: 30, pointerType: 'touch' })
    realPointer('pointerup', { at: 50, pointerType: 'touch' })
    press({ at: 200 }, 'touch')

    expect(lastHeard()).toEqual(['click 1 trigger'])
  })

  it('hears a press that a document listener installed earlier stops', () => {
    stop()
    const stopPress = (event: Event) => event.stopImmediatePropagation()
    document.addEventListener('pointerdown', stopPress, true)
    stop = trackPointerPlace()

    press({})
    press({ at: 200 })
    document.removeEventListener('pointerdown', stopPress, true)

    expect(lastHeard()).toEqual(['click 2 trigger', 'dblclick 2 trigger'])
  })

  it.each(['pointerup', 'pointercancel'] as const)('is 1 for a press no real pointer made, after a double press on the page ends in %s', (end) => {
    realPointer('pointerdown', { at: 0 })
    realPointer('pointerup', { at: 50 })
    realPointer('pointerdown', { at: 200 })
    realPointer(end, { at: 250 })
    const { u, v } = uvOf(...TRIGGER_BOX)
    for (let again = 0; again < 2; again++) {
      forwardPointer(root, u, v, 'down')
      forwardPointer(root, u, v, 'up')
    }

    expect(lastHeard()).toEqual(['click 1 trigger', 'click 1 trigger'])
  })
})
