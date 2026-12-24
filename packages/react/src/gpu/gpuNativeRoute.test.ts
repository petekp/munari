// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine, type CaptureEngine } from '@munari/core'
import { getOrCreateGpuHost, type RegisteredSurface } from './host'
import { createGpuNativeRouteManager } from './gpuNativeRoute'
import { makeTestSurface } from './gpuTestDoubles'

const nativeCapture: CaptureEngine = {
  name: 'html-in-canvas',
  native: true,
  honorsSurfaceLive: true,
  available: () => true,
  refusal: 'unused',
  createSource: () => { throw new Error('unused') },
}

const step = { isUnobstructed: () => true, invalidateHit: () => {} }
const duties = { closeRelay: () => {}, rearmRelay: () => {}, bridgePage: () => {} }

function element(parent: HTMLElement, zIndex = '') {
  const created = document.createElement('div')
  created.style.zIndex = zIndex
  parent.append(created)
  return created
}

let blockLeft = 0
const onRead = vi.fn<(marker: HTMLElement) => void>()

beforeEach(() => {
  blockLeft = 0
  setCaptureEngine(nativeCapture)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    onRead(this)
    return new DOMRect(blockLeft + (Number.parseFloat(this.style.left) || 0), Number.parseFloat(this.style.top) || 0, 0, 0)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  onRead.mockReset()
  document.body.replaceChildren()
})

function scene(id: string) {
  const host = getOrCreateGpuHost(id)
  Object.assign(host.viewport, { width: 800, height: 600 })
  host.viewport.proj.set([1 / 400, 0, 0, 0, 0, 1 / 300, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1])
  const page = element(document.body)
  const canvas = document.createElement('canvas')
  canvas.style.zIndex = '3'
  page.append(canvas)
  const routes = createGpuNativeRouteManager(host, canvas, duties, true)
  const card = (name: string, zIndex = '', overrides: Partial<Pick<RegisteredSurface, 'pointerRoute' | 'pointerEvents' | 'exclusive'>> = {}) => {
    const slot = element(page, zIndex)
    const sourceHost = element(slot)
    const root = element(sourceHost)
    const pose = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
    host.registerSurface(makeTestSurface({
      id: name, sourceHost: () => sourceHost, element: () => root, pageEl: () => slot,
      pointerRoute: () => 'auto', worldMat: () => pose, ...overrides,
    }))
    return { sourceHost, slot, root, moveTo: (x: number) => { pose[12] = x } }
  }
  return { card, draw: () => routes.stepAll(step) }
}

describe('the native route placement', () => {
  it('reads the page for every Surface before it moves any host', () => {
    const { card, draw } = scene('native-route-order')
    const cards = [card('first'), card('second'), card('third')]
    draw()
    const transforms = () => cards.map(({ sourceHost }) => sourceHost.style.transform)
    const drawn = transforms()
    const duringReads = new Set<string>()
    onRead.mockImplementation(() => { duringReads.add(transforms().join()) })
    for (const moved of cards) moved.moveTo(20)
    draw()
    expect([...duringReads]).toEqual([drawn.join()])
    for (const [index, transform] of transforms().entries()) expect(transform).not.toBe(drawn[index])
  })

  it('stands each host one above the tallest z-index over its own slot and the canvas', () => {
    const { card, draw } = scene('native-route-stacking')
    const cards = [card('tall', '7'), card('short', '1'), card('plain')]
    draw()
    draw()
    expect(cards.map(({ sourceHost }) => sourceHost.style.zIndex)).toEqual(['8', '4', '4'])
  })

  it('follows a page that moved or restacked a slot since the last frame', () => {
    const { card, draw } = scene('native-route-fresh')
    const { sourceHost, slot } = card('card')
    draw()
    const before = sourceHost.style.transform
    blockLeft = 40
    slot.style.zIndex = '9'
    draw()
    expect(sourceHost.style.transform).not.toBe(before)
    expect(sourceHost.style.zIndex).toBe('10')
  })

  it.each([
    ['moves', 'auto'],
    ['returns to the relay', 'relay'],
  ] as const)('places a Surface that registered before the one around it by where the outer host stands after it %s', (_, outerRoute) => {
    const { card, draw } = scene(`native-route-inside-${outerRoute}`)
    let route: 'auto' | 'relay' = 'auto'
    const inner = card('inner')
    const outer = card('outer', '', { pointerRoute: () => route })
    outer.root.append(inner.slot)
    onRead.mockImplementation((marker) => {
      const outerLeft = Number(outer.sourceHost.style.transform.split(',')[12] ?? 0)
      blockLeft = outer.sourceHost.contains(marker) ? outerLeft : 0
    })
    draw()
    draw()
    outer.moveTo(30)
    route = outerRoute
    draw()
    const placed = inner.sourceHost.style.transform
    draw()
    expect(placed).toBe(inner.sourceHost.style.transform)
  })

  it('reads nothing for a Surface that cannot ride', () => {
    const { card, draw } = scene('native-route-relay')
    card('relayed', '', { pointerRoute: () => 'relay' })
    card('silent', '', { pointerEvents: () => 'none' })
    card('shared', '', { exclusive: () => false })
    draw()
    setCaptureEngine({ ...nativeCapture, name: 'snapdom', native: false })
    card('without the engine')
    draw()
    expect(onRead).not.toHaveBeenCalled()
  })
})
