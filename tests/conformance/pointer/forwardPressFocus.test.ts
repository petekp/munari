// @vitest-environment happy-dom — happy-dom is a root devDependency (package.json)

// A relayed press does what the browser does for a real one (decisions.md
// #139). Each expectation is what Chrome 159 did for the same trusted press on
// the page; probe:api-regressions repeats that comparison in Chrome.

import { beforeEach, describe, expect, it } from 'vitest'
import { forwardPointer, trackPointerPlace, type ForwardPointerSample } from '@munari/core'
import {
  TRIGGER_BOX,
  box,
  installForwardFixture,
  pointerSample,
  root,
  sibling,
  trigger,
  trusted,
  uvOf,
} from './forwardFixture'

installForwardFixture()

const EVENTS = ['pointerdown', 'mousedown', 'focus', 'pointerup', 'mouseup', 'click'] as const
const touch = pointerSample({ pointerId: 7, pointerType: 'touch' })
const at = uvOf(...TRIGGER_BOX)
const down = (sample?: ForwardPointerSample) => forwardPointer(root, at.u, at.v, 'down', sample)
const up = (sample?: ForwardPointerSample) => forwardPointer(root, at.u, at.v, 'up', sample)

let heard: string[]
const listen = (el: Element) => {
  for (const type of EVENTS) el.addEventListener(type, () => heard.push(type))
}

beforeEach(() => {
  heard = []
  listen(trigger)
  sibling.focus()
})

describe('where and when a relayed press moves focus', () => {
  it('focuses at the down, after the mousedown listeners', () => {
    down()

    expect(document.activeElement).toBe(trigger)
    expect(heard).toEqual(['pointerdown', 'mousedown', 'focus'])
  })

  it('leaves focus and sends the click when mousedown is prevented', () => {
    trigger.addEventListener('mousedown', (event) => event.preventDefault())

    down()
    up()

    expect(document.activeElement).toBe(sibling)
    expect(heard).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
  })

  it('sends no mouse events around a prevented pointerdown', () => {
    trigger.addEventListener('pointerdown', (event) => event.preventDefault())

    down()
    up()

    expect(document.activeElement).toBe(sibling)
    expect(heard).toEqual(['pointerdown', 'pointerup', 'click'])
  })

  it.each([
    ['pointerdown', -1],
    ['pointermove', 0],
  ])('leaves the next press on the page its own focus when the browser announces it by %s', (type, button) => {
    const press = { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 1 }
    const stop = trackPointerPlace()
    document.body.dispatchEvent(trusted(new PointerEvent('pointerdown', press)))
    down()
    const own = trusted(new MouseEvent('mousedown', press))
    document.body.dispatchEvent(own)
    expect(own.defaultPrevented).toBe(true)

    document.body.dispatchEvent(trusted(new PointerEvent('pointermove', { ...press, button: -1, buttons: 0 })))
    document.body.dispatchEvent(trusted(new PointerEvent(type, { ...press, button })))
    const next = trusted(new MouseEvent('mousedown', press))
    document.body.dispatchEvent(next)
    expect(next.defaultPrevented).toBe(false)
    stop()
  })

  it('sends a touch its mouse events and focus after it lifts', () => {
    down(touch)
    expect(heard).toEqual(['pointerdown'])
    expect(document.activeElement).toBe(sibling)

    up(touch)

    expect(heard).toEqual(['pointerdown', 'pointerup', 'mousedown', 'focus', 'mouseup', 'click'])
  })

  it('sends no mouse events to a touch released off the content it pressed', () => {
    down(touch)
    forwardPointer(root, 2, 2, 'up', touch)

    expect(heard).not.toContain('mousedown')
    expect(document.activeElement).toBe(sibling)
  })
})

describe('a press on a label', () => {
  let label: HTMLLabelElement
  let field: HTMLInputElement

  beforeEach(() => {
    label = document.createElement('label')
    label.htmlFor = 'field'
    label.textContent = 'Name'
    field = document.createElement('input')
    field.id = 'field'
    root.append(label, field)
    box(label, 20, 200, 120, 240)
    box(field, 20, 260, 120, 300)
  })

  const press = () => {
    const point = uvOf(20, 200, 120, 240)
    forwardPointer(root, point.u, point.v, 'down')
    forwardPointer(root, point.u, point.v, 'up')
  }

  // happy-dom clicks the control inside the label's own dispatch, so the order
  // of that focus and the control's click is probe:api-regressions' to check.
  it('focuses the control of the label', () => {
    press()

    expect(document.activeElement).toBe(field)
  })

  it('focuses the control when a handler stops the click', () => {
    label.addEventListener('click', (event) => event.stopPropagation())

    press()

    expect(document.activeElement).toBe(field)
  })

  it('leaves the control alone for a press on a disabled button in the label', () => {
    const button = document.createElement('button')
    button.disabled = true
    label.append(button)
    box(button, 20, 200, 120, 240)

    press()

    expect(document.activeElement).not.toBe(field)
  })

  it('leaves the control alone when the click is prevented', () => {
    label.addEventListener('click', (event) => event.preventDefault())

    press()

    expect(document.activeElement).not.toBe(field)
  })
})

describe('the canvas mousedown of a relayed gesture', () => {
  const realMousedown = () => {
    const event = trusted(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    document.body.dispatchEvent(event)
    return event
  }

  const realPointerdown = (isPrimary: boolean) =>
    document.body.dispatchEvent(trusted(new PointerEvent('pointerdown', { bubbles: true, isPrimary })))

  it('is cancelled, so it cannot move focus off the content', () => {
    down()

    expect(realMousedown().defaultPrevented).toBe(true)
    expect(realMousedown().defaultPrevented).toBe(true)
  })

  it('stays cancelled when a second pointer goes down', () => {
    down()
    realPointerdown(false)

    expect(realMousedown().defaultPrevented).toBe(true)
  })

  it('is left alone once another press has begun', () => {
    down()
    realPointerdown(true)

    expect(realMousedown().defaultPrevented).toBe(false)
  })
})
