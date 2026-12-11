// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installHoldMarker, type HoldMarkerScope } from './holdMarker.ts'
import { pageClockNow } from './pageClock.ts'
import { installMovingInk } from './movingInk.ts'
import { installPageInk } from './pageInk.ts'

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function slot(held: boolean): HTMLElement {
  const holder = document.createElement('div')
  holder.setAttribute('data-gpu-page-slot', '')
  holder.style.visibility = held ? 'hidden' : 'visible'
  document.body.append(holder)
  return holder
}

function heldPageCopy(attribute: 'data-munari-page' | 'data-munari-snapshot'): HTMLElement {
  const element = document.createElement('div')
  element.setAttribute(attribute, '')
  element.setAttribute('inert', '')
  element.setAttribute('aria-hidden', 'true')
  element.style.visibility = 'hidden'
  document.body.append(element)
  return element
}

describe('installHoldMarker', () => {
  let scope: HoldMarkerScope | null = null
  const drawing = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext')

  beforeEach(() => {
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: () => ({ fillRect() {} }) })
    if (!('ResizeObserver' in window)) Object.defineProperty(window, 'ResizeObserver', { configurable: true, value: class { observe() {} unobserve() {} disconnect() {} } })
    installPageInk()
    installMovingInk()
  })
  afterEach(() => {
    scope?.dispose()
    scope = null
    if (drawing) Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', drawing)
    document.body.replaceChildren()
  })

  it('records a change when one Surface lifts as another lands in the same task', async () => {
    const landing = slot(true)
    const lifting = slot(false)
    scope = installHoldMarker({ freezeFrames: 0, exclude: [], include: [] })
    landing.style.visibility = 'visible'
    lifting.style.visibility = 'hidden'
    await settle()
    expect(scope.changes.map((change) => [change.held, change.sequence])).toEqual([[1, 1]])
  })

  it('records no change when the same holders stay held', async () => {
    const held = slot(true)
    scope = installHoldMarker({ freezeFrames: 0, exclude: [], include: [] })
    held.style.visibility = 'hidden'
    held.dataset.touched = ''
    await settle()
    expect(scope.changes).toEqual([])
  })

  it('counts a held page root and not the placeholder copy left on the page', async () => {
    heldPageCopy('data-munari-page')
    scope = installHoldMarker({ freezeFrames: 0, exclude: [], include: [] })
    heldPageCopy('data-munari-snapshot')
    await settle()
    expect(scope.held()).toBe(1)
    expect(scope.changes).toEqual([])
  })

  it('keeps the ink a root page root showed before its first lift in that lift\'s region, and none from a page root never lifted', async () => {
    const resting = document.createElement('div')
    resting.setAttribute('data-munari-page', '')
    const film = document.createElement('video')
    film.getBoundingClientRect = () => new DOMRect(300, 300, 80, 30)
    resting.append(film)
    document.body.append(resting)
    const page = document.createElement('div')
    page.setAttribute('data-munari-page', '')
    const content = document.createElement('p')
    content.getBoundingClientRect = () => new DOMRect(10, 20, 100, 40)
    page.append(content)
    document.body.append(page)
    scope = installHoldMarker({ freezeFrames: 0, exclude: [], include: [] })
    document.body.append(content)
    page.inert = true
    page.setAttribute('aria-hidden', 'true')
    page.style.visibility = 'hidden'
    await settle()
    expect(scope.changes.map((change) => change.region)).toEqual([{ left: 10, top: 20, right: 110, bottom: 60 }])
  })

  it('records no change when a held page root is copied into a parked capture host', async () => {
    heldPageCopy('data-munari-page')
    const host = document.createElement('div')
    host.setAttribute('data-munari-parked', '')
    document.body.append(host)
    scope = installHoldMarker({ freezeFrames: 0, exclude: [], include: [] })
    const copy = heldPageCopy('data-munari-page')
    host.append(copy)
    await settle()
    copy.replaceWith(heldPageCopy('data-munari-page'))
    await settle()
    expect(scope.held()).toBe(1)
    expect(scope.changes).toEqual([])
  })

  it('leaves the page clock running while it freezes performance.now after a change', async () => {
    const lifting = slot(false)
    scope = installHoldMarker({ freezeFrames: 10_000, exclude: [], include: [] })
    lifting.style.visibility = 'hidden'
    await settle()
    const frozen = performance.now()
    const clock = pageClockNow()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(performance.now()).toBe(frozen)
    expect(pageClockNow() - clock).toBeGreaterThanOrEqual(15)
  })

  it('freezes performance.now at the first reading in the animation-frame callback that changed the hold', async () => {
    const lifting = slot(false)
    scope = installHoldMarker({ freezeFrames: 10_000, exclude: [], include: [] })
    const firstReading = await new Promise<number>((resolve) => window.requestAnimationFrame(() => {
      const reading = performance.now()
      const until = pageClockNow() + 5
      while (pageClockNow() < until);
      lifting.style.visibility = 'hidden'
      resolve(reading)
    }))
    await settle()
    expect(scope.changes).toHaveLength(1)
    expect(performance.now()).toBe(firstReading)
  })

  it('holds frame timestamps from a press while performance.now runs, until the window after the change', async () => {
    const lifting = slot(false)
    const frame = () => new Promise<number>((resolve) => window.requestAnimationFrame(resolve))
    scope = installHoldMarker({ freezeFrames: 2, exclude: [], include: [] })
    const pressedFrame = await frame()
    const pressedClock = performance.now()
    scope.press()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(await frame()).toBe(pressedFrame)
    expect(performance.now() - pressedClock).toBeGreaterThanOrEqual(15)
    lifting.style.visibility = 'hidden'
    await settle()
    let resumed = pressedFrame
    for (let frames = 0; frames < 10 && resumed === pressedFrame; frames++) resumed = await frame()
    expect(resumed).toBeGreaterThan(pressedFrame)
  })
})
