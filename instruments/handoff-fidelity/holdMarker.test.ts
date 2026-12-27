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

  it('keeps the focus ring and following text but excludes the input interior on the first lift into a parked host', async () => {
    const surface = document.createElement('div')
    const page = document.createElement('div')
    page.setAttribute('data-munari-page', '')
    const form = document.createElement('form')
    form.style.isolation = 'isolate'
    const field = document.createElement('input')
    field.style.outline = '2px solid black'
    field.style.outlineOffset = '1px'
    field.getBoundingClientRect = () => new DOMRect(30, 24, 100, 20)
    const note = document.createElement('p')
    note.getBoundingClientRect = () => new DOMRect(30, 64, 100, 16)
    form.append(field, note)
    page.append(form)
    const host = document.createElement('div')
    host.setAttribute('data-munari-parked', '')
    surface.append(page, host)
    document.body.append(surface)
    scope = installHoldMarker({ freezeFrames: 0, exclude: [], include: [] })
    field.focus()
    host.append(form)
    note.getBoundingClientRect = () => new DOMRect(-1000, -1000, 100, 16)
    field.focus()
    page.inert = true
    page.setAttribute('aria-hidden', 'true')
    page.style.visibility = 'hidden'
    surface.setAttribute('data-munari-held', 'paint')
    surface.style.visibility = 'hidden'
    await expect.poll(() => scope?.changes[0]?.afterCaret).toHaveLength(5)
    expect(document.activeElement).toBe(field)
    expect(scope.changes[0]?.afterCaret).toEqual(expect.arrayContaining([
      { left: 27, top: 21, right: 133, bottom: 24 },
      { left: 27, top: 44, right: 133, bottom: 47 },
      { left: 27, top: 24, right: 30, bottom: 44 },
      { left: 130, top: 24, right: 133, bottom: 44 },
      { left: 30, top: 64, right: 130, bottom: 80 },
    ]))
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
