// @vitest-environment happy-dom — happy-dom is a root devDependency (package.json)

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearPointerState,
  forwardPointer,
  forwardWheel,
  trackFocusModality,
} from '@munari/core'
import {
  ROOT,
  box,
  uvOf,
  root,
  trigger,
  sibling,
  TRIGGER_BOX,
  SIBLING_BOX,
  pointerSample,
  installForwardFixture,
} from './forwardFixture'

installForwardFixture()

describe('focus modality mirroring', () => {
  // The browser decides ring-or-no-ring by asking how the user last
  // interacted, and its heuristic hears only TRUSTED events — so focus that
  // follows a forwarded click reads as keyboard and shows a ring a real page
  // wouldn't. The forwarder mirrors the verdict it knows to be correct as
  // `data-pointer-focus`; the consumer's `focus-visible` variant excludes it.

  let release: () => void

  beforeEach(() => {
    release = trackFocusModality()
    // The mirror's modality is module state; a previous test may have left it
    // on 'pointer'. A keydown is the public way to reset it.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
  })

  afterEach(() => release())

  const clickOn = (boxCoords: readonly [number, number, number, number]) => {
    const at = uvOf(...boxCoords)
    forwardPointer(root, at.u, at.v, 'down')
    forwardPointer(root, at.u, at.v, 'up')
  }

  it('stamps the button a forwarded click focuses', () => {
    clickOn(TRIGGER_BOX)

    expect(document.activeElement).toBe(trigger)
    expect(trigger.hasAttribute('data-pointer-focus')).toBe(true)
  })

  it('stamps a script focus that follows a forwarded press', () => {
    // The case the whole mirror exists for: Radix FocusScope autofocuses the
    // first tabbable of a popover it opened in reaction to our click. That
    // focus is not ours, but the interaction that caused it was.
    const at = uvOf(...TRIGGER_BOX)
    forwardPointer(root, at.u, at.v, 'down')

    sibling.focus()

    expect(sibling.hasAttribute('data-pointer-focus')).toBe(true)
  })

  it('a keyboard interaction re-earns the ring for the next focus', () => {
    clickOn(TRIGGER_BOX)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))

    sibling.focus()

    expect(sibling.hasAttribute('data-pointer-focus')).toBe(false)
  })

  it('modifier keys are not a keyboard interaction', () => {
    // A pointer user holding Shift mid-gesture has not switched to the
    // keyboard; the browser's heuristic ignores lone modifiers and so do we.
    clickOn(TRIGGER_BOX)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }))

    sibling.focus()

    expect(sibling.hasAttribute('data-pointer-focus')).toBe(true)
  })

  it('never stamps an element that takes keyboard input', () => {
    // The browser's own carve-out: click into a text field and the ring is
    // information, not noise. Only button-like things get suppressed.
    const input = document.createElement('input')
    input.type = 'text'
    root.append(input)
    const INPUT_BOX = [20, 200, 120, 240] as const
    box(input, ...INPUT_BOX)

    clickOn(INPUT_BOX)

    expect(document.activeElement).toBe(input)
    expect(input.hasAttribute('data-pointer-focus')).toBe(false)
  })

  it('the stamp leaves with focus', () => {
    // A stale stamp would suppress a later, legitimately keyboard-earned ring
    // on the same element.
    clickOn(TRIGGER_BOX)
    expect(trigger.hasAttribute('data-pointer-focus')).toBe(true)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    sibling.focus()

    expect(trigger.hasAttribute('data-pointer-focus')).toBe(false)
  })

  it('released listeners stop stamping', () => {
    release()
    // Re-install so afterEach's release stays balanced, then release for real.
    const again = trackFocusModality()
    again()

    const at = uvOf(...TRIGGER_BOX)
    forwardPointer(root, at.u, at.v, 'down')
    sibling.focus()

    expect(sibling.hasAttribute('data-pointer-focus')).toBe(false)
    release = trackFocusModality() // rebalance for afterEach
  })
})

describe('pointer release activation', () => {
  const at = uvOf(...TRIGGER_BOX)

  it('clicks the common ancestor of the press and release without activating the release sibling', () => {
    const targets: EventTarget[] = []
    root.addEventListener('click', (event) => { if (event.target) targets.push(event.target) })
    const overSibling = uvOf(...SIBLING_BOX)

    forwardPointer(root, at.u, at.v, 'down')
    forwardPointer(root, overSibling.u, overSibling.v, 'up')

    expect(targets).toEqual([root])
    expect(document.activeElement).toBe(trigger)
  })

  it.each([1, 2])('releases button %s without a primary click', (button) => {
    let clicks = 0
    trigger.addEventListener('click', () => clicks++)
    const sample = pointerSample({ button, buttons: button === 1 ? 4 : 2 })

    forwardPointer(root, at.u, at.v, 'down', sample)
    forwardPointer(root, at.u, at.v, 'up', { ...sample, buttons: 0 })

    expect(clicks).toBe(0)
    expect(trigger.hasAttribute('data-active')).toBe(false)
  })

  it.each([
    { name: 'a primary press on the select', startsOnSelect: true, button: 0, value: 'second', changes: 1 },
    { name: 'a secondary press on the select', startsOnSelect: true, button: 2, value: 'first', changes: 0 },
    { name: 'a press on a sibling', startsOnSelect: false, button: 0, value: 'first', changes: 0 },
  ])('updates a synthetic select only for admitted activation: $name', ({ startsOnSelect, button, value, changes }) => {
    const select = document.createElement('select')
    select.innerHTML = '<option value="first">First</option><option value="second">Second</option>'
    root.append(select)
    box(select, ...SIBLING_BOX)
    const overSelect = uvOf(...SIBLING_BOX)
    const sample = pointerSample({ button, buttons: button === 2 ? 2 : 1 })
    const pressAt = startsOnSelect ? overSelect : at
    let heard = 0
    select.addEventListener('change', () => heard++)

    forwardPointer(root, pressAt.u, pressAt.v, 'down', sample)
    forwardPointer(root, overSelect.u, overSelect.v, 'up', { ...sample, buttons: 0 })

    expect(select.value).toBe(value)
    expect(heard).toBe(changes)
  })

  it('releases without inventing a click or changing focus when no press was forwarded', () => {
    let clicks = 0
    trigger.addEventListener('click', () => clicks++)
    sibling.focus()

    forwardPointer(root, at.u, at.v, 'up')

    expect(clicks).toBe(0)
    expect(document.activeElement).toBe(sibling)
  })

  it('unwinds a press released over content that no longer accepts the pointer', () => {
    let cancelled = 0
    let clicks = 0
    trigger.addEventListener('pointercancel', () => cancelled++)
    trigger.addEventListener('click', () => clicks++)
    const held = pointerSample({ buttons: 1 })
    forwardPointer(root, at.u, at.v, 'down', held)
    root.style.pointerEvents = 'none'
    trigger.style.pointerEvents = 'none'

    forwardPointer(root, at.u, at.v, 'up')

    expect(cancelled).toBe(1)
    expect(clicks).toBe(0)
    expect(trigger.hasAttribute('data-active')).toBe(false)
    expect(forwardPointer(root, at.u, at.v, 'move', held)).toBeNull()
  })
})

describe('a press held off the content', () => {
  const at = uvOf(...TRIGGER_BOX)
  const outside = { u: 1.5, v: at.v }
  const outsideX = Math.round(ROOT.left + 1.5 * (ROOT.right - ROOT.left))

  it('reaches the pressed element as moves and a pointerup, with no click', () => {
    const heard: string[] = []
    for (const type of ['pointermove', 'pointerup', 'pointercancel', 'click']) {
      trigger.addEventListener(type, (event) => {
        if (event instanceof MouseEvent) heard.push(`${type} ${Math.round(event.clientX)}`)
      })
    }
    const held = pointerSample({ buttons: 1 })
    forwardPointer(root, at.u, at.v, 'down', held)
    forwardPointer(root, outside.u, outside.v, 'move', held)
    forwardPointer(root, outside.u, outside.v, 'up')

    expect(heard).toEqual([`pointermove ${outsideX}`, `pointerup ${outsideX}`])
    expect(trigger.hasAttribute('data-active')).toBe(false)
    expect(forwardPointer(root, at.u, at.v, 'move', held)).toBeNull()
  })
})

describe('pointer identity and cancellation', () => {
  const at = uvOf(...TRIGGER_BOX)
  const pen = pointerSample({
    pointerId: 23,
    pointerType: 'pen',
    isPrimary: false,
    buttons: 1,
    pressure: 0.72,
    width: 5,
    height: 7,
    tiltX: 18,
    tiltY: -11,
    twist: 91,
    altKey: true,
    shiftKey: true,
  })

  it('preserves the complete native sample through down and move', () => {
    const seen: PointerEvent[] = []
    trigger.addEventListener('pointerdown', (event) => seen.push(event))
    trigger.addEventListener('pointermove', (event) => seen.push(event))

    forwardPointer(root, at.u, at.v, 'down', pen)
    forwardPointer(root, at.u, at.v, 'move', pen)

    expect(seen).toHaveLength(2)
    for (const event of seen) {
      expect({
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        isPrimary: event.isPrimary,
        buttons: event.buttons,
        pressure: event.pressure,
        width: event.width,
        height: event.height,
        tiltX: event.tiltX,
        tiltY: event.tiltY,
        twist: event.twist,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
      }).toEqual({
        pointerId: 23,
        pointerType: 'pen',
        isPrimary: false,
        buttons: 1,
        pressure: 0.72,
        width: 5,
        height: 7,
        tiltX: 18,
        tiltY: -11,
        twist: 91,
        altKey: true,
        shiftKey: true,
      })
    }
    forwardPointer(root, at.u, at.v, 'cancel', { ...pen, buttons: 0, pressure: 0 })
  })

  it('cancels active state without release, click, or focus behavior', () => {
    const heard: string[] = []
    for (const type of ['pointercancel', 'pointerup', 'mouseup', 'click']) {
      trigger.addEventListener(type, () => heard.push(type))
    }
    forwardPointer(root, at.u, at.v, 'down', pen)
    forwardPointer(root, at.u, at.v, 'cancel', { ...pen, buttons: 0, pressure: 0 })

    expect(heard).toEqual(['pointercancel'])
    expect(trigger.hasAttribute('data-active')).toBe(false)
    expect(forwardPointer(root, at.u, at.v, 'move', pen)).toBeNull()
  })

  it('cancels the pressed pointer after a different pointer updates hover', () => {
    const cancelled: number[] = []
    trigger.addEventListener('pointercancel', (event) => cancelled.push(event.pointerId))
    forwardPointer(root, at.u, at.v, 'down', pen)
    forwardPointer(root, at.u, at.v, 'move', pointerSample())

    expect(forwardPointer(root, at.u, at.v, 'cancel', pointerSample())).toBeNull()
    expect(forwardPointer(root, at.u, at.v, 'up', pointerSample())).toBeNull()
    expect(trigger.hasAttribute('data-active')).toBe(true)

    forwardPointer(root, at.u, at.v, 'cancel', { ...pen, buttons: 0, pressure: 0 })

    expect(cancelled).toEqual([pen.pointerId])
    expect(trigger.hasAttribute('data-active')).toBe(false)
    expect(forwardPointer(root, at.u, at.v, 'move', pen)).toBeNull()
  })

  it('keeps the latest identity for boundary and departure events', () => {
    const identities: Array<[number, string]> = []
    trigger.addEventListener('pointerleave', (event) => {
      identities.push([event.pointerId, event.pointerType])
    })
    forwardPointer(root, at.u, at.v, 'move', { ...pen, buttons: 0, pressure: 0 })
    clearPointerState(root)
    expect(identities).toEqual([[23, 'pen']])
  })
})

describe('a disabled control', () => {
  const TYPES = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'] as const
  const POINTER_ONLY = ['pointerdown', 'pointerup']
  let button: HTMLButtonElement
  let icon: HTMLSpanElement
  let heard: string[]

  beforeEach(() => {
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('the fixture trigger is not a button')
    button = trigger
    icon = document.createElement('span')
    button.append(icon)
    box(icon, 30, 30, 50, 50)
    heard = []
    for (const type of TYPES) {
      root.addEventListener(type, () => heard.push(type))
      root.addEventListener(type, () => heard.push(`capture ${type}`), { capture: true })
    }
  })

  const rootHeard = () => heard.filter((entry) => !entry.startsWith('capture '))
  const captureHeard = () => heard.filter((entry) => entry.startsWith('capture ')).map((entry) => entry.slice(8))
  const press = (boxCoords: readonly [number, number, number, number], between = () => {}) => {
    const at = uvOf(...boxCoords)
    forwardPointer(root, at.u, at.v, 'down')
    between()
    forwardPointer(root, at.u, at.v, 'up')
  }

  it.each([
    ['the control', TRIGGER_BOX],
    ['content inside it', [30, 30, 50, 50] as const],
  ])('keeps mouse events and the click from ancestors of %s', (_name, at) => {
    button.disabled = true

    press(at)

    expect(rootHeard()).toEqual(POINTER_ONLY)
    expect(captureHeard()).toEqual(POINTER_ONLY)
  })

  it('clicks an aria-disabled button, as the page does', () => {
    button.setAttribute('aria-disabled', 'true')

    press(TRIGGER_BOX)

    expect(rootHeard()).toEqual([...TYPES])
  })

  it('leaves focus where the click handler that disabled the control put it', () => {
    const field = document.createElement('input')
    root.append(field)
    button.addEventListener('click', () => {
      button.disabled = true
      field.focus()
    })

    press(TRIGGER_BOX)

    expect(document.activeElement).toBe(field)
  })

  it('passes hover, moves and wheel on to a disabled control', () => {
    button.disabled = true
    const heard: string[] = []
    for (const type of ['pointerover', 'mouseover', 'mousemove', 'wheel']) {
      button.addEventListener(type, () => heard.push(type))
    }
    const { u, v, x, y } = uvOf(...TRIGGER_BOX)

    forwardPointer(root, u, v, 'move')
    forwardWheel(root, x, y, { deltaX: 0, deltaY: 10 })

    expect(heard).toEqual(['pointerover', 'mouseover', 'mousemove', 'wheel'])
  })

  it('sends no click when the control is disabled between press and release', () => {
    sibling.focus()

    press(TRIGGER_BOX, () => {
      button.disabled = true
    })

    // The browser itself drops focus from a disabled control; happy-dom
    // does not, and probe:api-regressions covers it in Chrome.
    expect(rootHeard()).toEqual(['pointerdown', 'mousedown', 'pointerup'])
  })

  it('clicks without focusing when the control is enabled between press and release', () => {
    button.disabled = true
    sibling.focus()

    press(TRIGGER_BOX, () => {
      button.disabled = false
    })

    expect(rootHeard()).toEqual(['pointerdown', 'pointerup', 'mouseup', 'click'])
    expect(document.activeElement).toBe(document.body)
  })

  it('keeps a select shut when it was disabled at the press', () => {
    const select = document.createElement('select')
    select.innerHTML = '<option value="a">a</option><option value="b">b</option>'
    select.disabled = true
    root.append(select)
    box(select, 20, 200, 120, 240)

    press([20, 200, 120, 240], () => {
      select.disabled = false
    })

    expect(select.value).toBe('a')
  })

  it('leaves a disabled checkbox unchecked', () => {
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.disabled = true
    root.append(checkbox)
    box(checkbox, 20, 200, 40, 220)

    press([20, 200, 40, 220])

    expect(checkbox.checked).toBe(false)
  })

  // Which controls inside a fieldset match :disabled is the browser's rule, and
  // happy-dom lacks it; probe:api-regressions covers those in Chrome.
  it('clicks plain content inside a disabled fieldset, as the page does', () => {
    const fieldset = document.createElement('fieldset')
    const text = document.createElement('div')
    fieldset.disabled = true
    fieldset.append(text)
    root.append(fieldset)
    box(fieldset, 20, 200, 200, 320)
    box(text, 20, 200, 120, 240)

    press([20, 200, 120, 240])

    expect(rootHeard()).toEqual([...TYPES])
  })
})
