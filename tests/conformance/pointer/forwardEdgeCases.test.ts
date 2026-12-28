// @vitest-environment happy-dom
// Pointer relay resilience across window blur, Surface-to-Surface-to-empty exits,
// disabled form controls, and non-editable contenteditable attributes.

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ACTIVE_ATTR,
  clearPointerState,
  forwardPointer,
  hasMirroredActive,
  hasMirroredHover,
  HOVER_ATTR,
  seedActiveFromPage,
  seedHoverFromPage,
  trackDrag,
  trackPointerPlace,
  type ForwardPointerSample,
} from '@munari/core'

function box(el: Element, left: number, top: number, right: number, bottom: number) {
  const rect = new DOMRect(left, top, right - left, bottom - top)
  el.getBoundingClientRect = () => rect
}

const sample = (overrides: Partial<ForwardPointerSample> = {}): ForwardPointerSample => ({
  pointerId: 1,
  pointerType: 'mouse',
  isPrimary: true,
  button: 0,
  buttons: 0,
  pressure: 0,
  width: 1,
  height: 1,
  tiltX: 0,
  tiltY: 0,
  twist: 0,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...overrides,
})

describe('forwardEvents edge cases', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('unwedges deferred hover clears when the window blurs mid-press', async () => {
    const stopDrag = trackDrag()
    const root = document.createElement('div')
    const button = document.createElement('button')
    root.append(button)
    document.body.append(root)
    box(root, 0, 0, 100, 100)
    box(button, 10, 10, 90, 90)

    try {
      forwardPointer(root, 0.5, 0.5, 'down', sample({ buttons: 1, pressure: 0.5 }))
      clearPointerState(root)
      // Deferred while drag is active.
      expect(button.hasAttribute(HOVER_ATTR)).toBe(true)

      window.dispatchEvent(new Event('blur'))
      await Promise.resolve()
      expect(button.hasAttribute(HOVER_ATTR)).toBe(false)
    } finally {
      stopDrag()
    }
  })

  it('clears lastForward when the destination Surface also departs so earlier away-moves aim off-surface', () => {
    const frames: FrameRequestCallback[] = []
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb)
      return frames.length
    })

    const surfaceA = document.createElement('div')
    const btnA = document.createElement('button')
    surfaceA.append(btnA)
    const surfaceB = document.createElement('div')
    const btnB = document.createElement('button')
    surfaceB.append(btnB)
    document.body.append(surfaceA, surfaceB)
    box(surfaceA, 0, 0, 100, 100)
    box(btnA, 0, 0, 100, 100)
    box(surfaceB, 200, 200, 300, 300)
    box(btnB, 200, 200, 300, 300)

    const awayPositionsOnA: Array<[number, number]> = []
    surfaceA.addEventListener('pointermove', (event) => {
      awayPositionsOnA.push([event.clientX, event.clientY])
    })

    // Enter A, cross to B (A begins 3-frame departure), then immediately leave B for empty space.
    forwardPointer(surfaceA, 0.5, 0.5, 'move')
    awayPositionsOnA.length = 0
    forwardPointer(surfaceB, 0.5, 0.5, 'move')
    clearPointerState(surfaceA)
    clearPointerState(surfaceB)

    const firstStepForA = frames[0]
    expect(firstStepForA).toBeDefined()
    firstStepForA!(16)
    expect(awayPositionsOnA[0]?.[0]).toBeLessThan(0)
    expect(awayPositionsOnA[0]?.[1]).toBeLessThan(0)
  })

  it('blurs an active input when clicking a disabled button or contenteditable="false" block', () => {
    const root = document.createElement('div')
    const input = document.createElement('input')
    const disabledBtn = document.createElement('button')
    disabledBtn.disabled = true
    const nonEditable = document.createElement('div')
    nonEditable.setAttribute('contenteditable', 'false')
    root.append(input, disabledBtn, nonEditable)
    document.body.append(root)
    box(root, 0, 0, 100, 300)
    box(input, 0, 0, 100, 80)
    box(disabledBtn, 0, 100, 100, 180)
    box(nonEditable, 0, 200, 100, 280)

    input.focus()
    expect(document.activeElement).toBe(input)
    forwardPointer(root, 0.5, 0.5, 'down', sample({ buttons: 1, pressure: 0.5 }))
    forwardPointer(root, 0.5, 0.5, 'up', sample({ buttons: 0 }))
    expect(document.activeElement).not.toBe(input)

    input.focus()
    expect(document.activeElement).toBe(input)
    forwardPointer(root, 0.5, 0.15, 'down', sample({ buttons: 1, pressure: 0.5 }))
    forwardPointer(root, 0.5, 0.15, 'up', sample({ buttons: 0 }))
    expect(document.activeElement).not.toBe(input)
  })

  it('seeds mirrored hover from page :hover without firing boundary events or synthetic active state', () => {
    const root = document.createElement('div')
    const card = document.createElement('div')
    const btn = document.createElement('button')
    card.append(btn)
    root.append(card)
    document.body.append(root)
    box(root, 0, 0, 100, 100)
    box(card, 0, 0, 100, 100)
    box(btn, 10, 10, 90, 90)

    card.setAttribute('data-sim-hover', '')
    btn.setAttribute('data-sim-hover', '')
    const origQueryAll = root.querySelectorAll.bind(root)
    vi.spyOn(root, 'querySelectorAll').mockImplementation((sel: string) =>
      sel === ':hover' ? origQueryAll('[data-sim-hover]') : origQueryAll(sel),
    )

    let boundaryCount = 0
    let clicks = 0
    btn.addEventListener('pointerover', () => { boundaryCount += 1 })
    btn.addEventListener('click', () => { clicks += 1 })

    const seeded = seedHoverFromPage(root)
    expect(seeded).toBe(btn)
    expect(hasMirroredHover(root)).toBe(true)
    expect(card.hasAttribute(HOVER_ATTR)).toBe(true)
    expect(btn.hasAttribute(HOVER_ATTR)).toBe(true)
    expect(btn.hasAttribute(ACTIVE_ATTR)).toBe(false)
    expect(boundaryCount).toBe(0)

    // Without a matching down inside the mirror, up must not synthesize a click.
    forwardPointer(root, 0.5, 0.5, 'up', sample({ buttons: 0 }))
    expect(clicks).toBe(0)

    clearPointerState(root)
    expect(hasMirroredHover(root)).toBe(false)
    expect(card.hasAttribute(HOVER_ATTR)).toBe(false)
    expect(btn.hasAttribute(HOVER_ATTR)).toBe(false)
  })

  it('seeds visual active twins from page :active without firing synthetic clicks and clears on trusted release', () => {
    const root = document.createElement('div')
    const card = document.createElement('div')
    const btn = document.createElement('button')
    card.append(btn)
    root.append(card)
    document.body.append(root)
    box(root, 0, 0, 100, 100)
    box(card, 0, 0, 100, 100)
    box(btn, 10, 10, 90, 90)

    card.setAttribute('data-sim-active', '')
    btn.setAttribute('data-sim-active', '')
    const origQueryAll = root.querySelectorAll.bind(root)
    vi.spyOn(root, 'querySelectorAll').mockImplementation((sel: string) =>
      sel === ':active' ? origQueryAll('[data-sim-active]') : origQueryAll(sel),
    )

    let clicks = 0
    btn.addEventListener('click', () => { clicks += 1 })

    const seeded = seedActiveFromPage(root)
    expect(seeded).toBe(btn)
    expect(hasMirroredActive(root)).toBe(true)
    expect(card.hasAttribute(ACTIVE_ATTR)).toBe(true)
    expect(btn.hasAttribute(ACTIVE_ATTR)).toBe(true)

    // Releasing inside forwardPointer must not synthesize a click from seeded active state alone.
    forwardPointer(root, 0.5, 0.5, 'up', sample({ buttons: 0 }))
    expect(clicks).toBe(0)

    // Trusted document pointerup unwinds seeded active twins automatically.
    const up = new Event('pointerup', { bubbles: true })
    Object.defineProperty(up, 'isTrusted', { value: true })
    document.dispatchEvent(up)
    expect(hasMirroredActive(root)).toBe(false)
    expect(card.hasAttribute(ACTIVE_ATTR)).toBe(false)
    expect(btn.hasAttribute(ACTIVE_ATTR)).toBe(false)
  })

  it('keeps a seeded press until its release, and one that was over until the browser drops :active', async () => {
    const stop = trackPointerPlace()
    const root = document.createElement('div')
    const button = document.createElement('button')
    root.append(button)
    document.body.append(root)
    let shownActive = true
    const matches = button.matches.bind(button)
    const queryAll = root.querySelectorAll.bind(root)
    vi.spyOn(root, 'querySelectorAll').mockImplementation((selector) => queryAll(selector === ':active' ? 'button' : selector))
    vi.spyOn(button, 'matches').mockImplementation((selector) => (selector === ':active' ? shownActive : matches(selector)))
    const touch = (type: string) => {
      const event = new PointerEvent(type, { pointerId: 7, pointerType: 'touch', bubbles: true })
      Object.defineProperty(event, 'isTrusted', { value: true })
      button.dispatchEvent(event)
    }
    const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))

    try {
      touch('pointerdown')
      seedActiveFromPage(root)
      shownActive = false
      await nextFrame()
      await nextFrame()
      expect(button.hasAttribute(ACTIVE_ATTR)).toBe(true)
      touch('pointerup')
      expect(button.hasAttribute(ACTIVE_ATTR)).toBe(false)

      shownActive = true
      seedActiveFromPage(root)
      await nextFrame()
      expect(button.hasAttribute(ACTIVE_ATTR)).toBe(true)
      shownActive = false
      await nextFrame()
      await nextFrame()
      expect(button.hasAttribute(ACTIVE_ATTR)).toBe(false)
    } finally {
      stop()
    }
  })
})
