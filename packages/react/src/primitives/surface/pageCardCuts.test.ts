// @vitest-environment happy-dom

import { setSurfaceHeld } from '@munari/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { joinPageCards, type PageCard } from '../../lib/pageCards'
import { createPageCardCuts, CUT_FLOATS, type GlowDraw } from './pageCardCuts'

const leaves: (() => void)[] = []
const canvas = document.createElement('canvas')

type Box = readonly [x: number, y: number, width: number, height: number]

function element(box: Box, css: string, parent: Element = document.body): HTMLElement {
  const made = document.createElement('div')
  made.style.cssText = `overflow: visible; ${css}`
  made.getBoundingClientRect = () => new DOMRect(...box)
  Object.defineProperties(made, { offsetWidth: { value: box[2] }, offsetHeight: { value: box[3] } })
  parent.append(made)
  return made
}

function join(element: HTMLElement, card: Partial<PageCard> = {}): HTMLElement {
  leaves.push(joinPageCards({ element, owner: element, canvas: () => canvas, covers: () => true, ...card }))
  return element
}

const OPAQUE = 'background-color: rgb(27, 27, 29)'
const lit = () => element([0, 0, 100, 100], OPAQUE)

const glowOf = (element: Element, draw: Partial<GlowDraw> = {}): GlowDraw => ({
  owner: element, element, renderOrder: 0, canvas, target: [800, 600],
  reach: (width, height) => ({ left: 0, top: 0, right: width, bottom: height }),
  isLifting: () => false,
  ...draw,
})

function cutBoxes(draw: GlowDraw, cuts = createPageCardCuts(() => {})) {
  leaves.push(cuts.rest)
  const read = cuts.read(draw)
  return Array.from({ length: read.length / CUT_FLOATS }, (_, i) => {
    const [x = 0, y = 0, halfWidth = 0, halfHeight = 0, ...rest] = read.slice(i * CUT_FLOATS, (i + 1) * CUT_FLOATS)
    return { box: [x - halfWidth, y - halfHeight, x + halfWidth, y + halfHeight], radii: rest.slice(0, 4), clip: rest.slice(4, 8), alpha: rest[8] }
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300)
  vi.stubGlobal('KeyframeEffect', class {})
  Object.defineProperty(document, 'getAnimations', { configurable: true, value: () => [] })
})

afterEach(() => {
  leaves.splice(0).forEach((leave) => leave())
  Reflect.deleteProperty(document, 'getAnimations')
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

it('cuts the box a card paints inside its wider slot, in the target\'s pixels', () => {
  const card = lit()
  const slot = join(element([120, 0, 200, 100], ''))
  element([120, 0, 80, 100], `${OPAQUE}; border-radius: 14px`, slot)
  canvas.getBoundingClientRect = () => new DOMRect(20, 10, 400, 300)
  const [cut, ...others] = cutBoxes(glowOf(card))
  expect(others).toEqual([])
  expect(cut).toMatchObject({ box: [200, -20, 360, 180], radii: [28, 28, 28, 28], alpha: 1 })
})

it('leaves the glow on what the scene shows, or would show under it', () => {
  const card = join(lit())
  const surface = element([120, 0, 50, 50], '')
  const held = join(element([120, 0, 50, 50], OPAQUE, surface))
  const holder = {}
  setSurfaceHeld(held, surface, holder, true)
  leaves.push(() => setSurfaceHeld(held, surface, holder, false))
  const lifting = join(element([120, 60, 50, 50], OPAQUE))
  join(element([120, 120, 50, 50], OPAQUE), { covers: (glowOrder) => glowOrder < 0 })
  const isLifting = ({ element }: PageCard) => element === lifting
  expect(cutBoxes(glowOf(card, { isLifting }))).toEqual([])
  expect(cutBoxes(glowOf(card, { isLifting: () => false }))).toHaveLength(1)
})

it('cuts a card that lifts into another canvas, whatever its render order', () => {
  const card = lit()
  join(element([120, 0, 50, 50], OPAQUE), { covers: () => false, canvas: () => document.createElement('canvas') })
  expect(cutBoxes(glowOf(card))).toHaveLength(1)
})

it('cuts a card that comes back to the page between two canvases\' draws', () => {
  const card = lit()
  const surface = element([120, 0, 50, 50], '')
  const neighbour = join(element([120, 0, 50, 50], OPAQUE, surface))
  const other = document.createElement('canvas')
  other.getBoundingClientRect = canvas.getBoundingClientRect
  const holder = {}
  setSurfaceHeld(neighbour, surface, holder, true)
  expect(cutBoxes(glowOf(card))).toEqual([])
  setSurfaceHeld(neighbour, surface, holder, false)
  expect(cutBoxes(glowOf(card, { canvas: other }))).toHaveLength(1)
})

it('leaves the glow on a panel the lit card stands on', () => {
  const card = lit()
  join(element([-50, -50, 300, 300], OPAQUE))
  expect(cutBoxes(glowOf(card))).toEqual([])
})

it('stops the glow only where overflow leaves the card visible, and as far as the card is opaque', () => {
  const card = lit()
  const scroller = element([120, 0, 100, 40], 'overflow: hidden; opacity: 0.5')
  join(element([120, 0, 100, 100], OPAQUE, scroller))
  expect(cutBoxes(glowOf(card))).toMatchObject([{ box: [240, 0, 440, 200], clip: [240, 0, 440, 80], alpha: 0.5 }])
})

it('draws again when what a page card paints changes, until the glow is out', async () => {
  const card = lit()
  const neighbour = join(element([120, 0, 50, 50], OPAQUE))
  const stranger = element([0, 200, 50, 50], OPAQUE)
  const redraw = vi.fn()
  const cuts = createPageCardCuts(redraw)
  cutBoxes(glowOf(card), cuts)
  await vi.advanceTimersByTimeAsync(100)
  redraw.mockClear()
  stranger.style.opacity = '0.5'
  neighbour.style.color = 'red'
  await vi.advanceTimersByTimeAsync(100)
  expect(redraw).not.toHaveBeenCalled()
  neighbour.style.opacity = '0.5'
  await vi.advanceTimersByTimeAsync(100)
  expect(redraw).toHaveBeenCalled()
  cuts.rest()
  redraw.mockClear()
  neighbour.style.opacity = '1'
  await vi.advanceTimersByTimeAsync(100)
  expect(redraw).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('reads each card and canvas rect once across multiple glows sharing a draw frame token, and refreshes on a new draw token', async () => {
  const cardReads = new Map<Element, number>()
  const tracked = (box: Box) => {
    const el = element(box, OPAQUE)
    cardReads.set(el, 0)
    el.getBoundingClientRect = () => {
      cardReads.set(el, (cardReads.get(el) ?? 0) + 1)
      return new DOMRect(...box)
    }
    return el
  }
  const c1 = join(tracked([0, 0, 80, 80]))
  const c2 = join(tracked([100, 0, 80, 80]))
  const c3 = join(tracked([200, 0, 80, 80]))
  const c4 = join(tracked([300, 0, 80, 80]))
  let canvasX = 0
  let canvasReads = 0
  canvas.getBoundingClientRect = () => {
    canvasReads += 1
    return new DOMRect(canvasX, 0, 400, 300)
  }
  const frameA = { length: 1 }
  cutBoxes(glowOf(c1, { frame: frameA }))
  const afterOne = new Map(cardReads)
  for (const el of [c2, c3, c4]) cutBoxes(glowOf(el, { frame: frameA }))
  expect(canvasReads).toBe(1)
  for (const [el, count] of cardReads) expect(count).toBe(afterOne.get(el))

  // Moving the canvas synchronously before a microtask must be seen by the next draw token.
  canvasX = 250
  const frameB = { length: 1 }
  const movedCuts = cutBoxes(glowOf(c1, { frame: frameB, reach: () => ({ left: 0, top: 0, right: 200, bottom: 200 }) }))
  expect(canvasReads).toBe(2)
  expect(movedCuts.length).toBeGreaterThan(0)
  // Without a frame token, synchronous draws never reuse stale rects across canvas moves.
  canvasX = 0
  cutBoxes(glowOf(c1))
  expect(canvasReads).toBe(3)
  await Promise.resolve()
})
