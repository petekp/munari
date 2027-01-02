// @vitest-environment happy-dom

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { getOrCreateGpuHost, hostInternals } from './host'
import { stubRenderer } from './gpuTestDoubles'
import { Surface } from './Surface'
import { drawItemsAt, makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'

const reports = new Set<() => void>()

function widthInLayout(element: HTMLElement): number {
  if (element.style.width) return Number.parseFloat(element.style.width)
  return element.parentElement ? widthInLayout(element.parentElement) : 0
}

function stubBlockLayout() {
  vi.stubGlobal('ResizeObserver', class implements ResizeObserver {
    private readonly elements = new Set<Element>()
    constructor(callback: ResizeObserverCallback) {
      const box = [{ inlineSize: 1, blockSize: 1 }]
      reports.add(() => {
        const entries = Array.from(this.elements, target => ({
          target, borderBoxSize: box, contentBoxSize: box, devicePixelContentBoxSize: box, contentRect: new DOMRect(0, 0, 1, 1),
        }))
        if (entries.length) callback(entries, this)
      })
    }
    observe(element: Element) { this.elements.add(element) }
    unobserve(element: Element) { this.elements.delete(element) }
    disconnect() { this.elements.clear() }
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) { return widthInLayout(this) })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40)
}

const layOut = () => flushSync(() => { for (const report of Array.from(reports)) report() })

beforeAll(async () => {
  await import('./finishLookup')
})

afterEach(() => {
  setCaptureEngine(null)
  reports.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

it('takes its width from the page while the scene holds its content', () => {
  stubBlockLayout()
  const { capture, engine } = makeCrossingTestCapture(vi.fn())
  Object.assign(capture, { painted: true, paintCount: 1 })
  setCaptureEngine(engine)
  const canvasId = 'width-follows-page'
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('Missing test canvas')
  host.renderer = stubRenderer().renderer
  internal.setEngine(makeCrossingTestEngine())
  const container = document.createElement('div')
  container.style.width = '400px'
  document.body.append(container)
  const root = createRoot(container)
  const render = (inScene: boolean) => flushSync(() => root.render(createElement(Surface, { canvasId, inScene }, createElement('p', { className: 'card' }, 'Card'))))
  const card = () => {
    const element = document.querySelector<HTMLElement>('.card')
    if (!element) throw new Error('Missing card')
    return element
  }
  try {
    render(true)
    layOut()
    const [surface] = internal.surfaces.values()
    if (!surface) throw new Error('Missing registered Surface')
    for (let tick = 1; tick <= 3; tick++) {
      const [item] = drawItemsAt(surface, host.viewport, tick * 16)
      item?.onPassComplete?.({ colorWritten: true, triangles: 2 })
    }
    expect(card().closest('[data-munari-source-host]')).not.toBeNull()
    expect(card().offsetWidth).toBe(400)

    container.style.width = '640px'
    layOut()
    expect(card().offsetWidth).toBe(640)

    container.style.width = '300px'
    layOut()
    expect(card().offsetWidth).toBe(300)

    render(false)
    const slot = container.querySelector<HTMLElement>('[data-gpu-page-slot]')
    for (let tick = 4; tick <= 8; tick++) {
      const [item] = drawItemsAt(surface, host.viewport, tick * 16)
      item?.onPassComplete?.({ colorWritten: true, triangles: 2 })
    }
    expect(slot?.contains(card())).toBe(true)
    expect([slot?.style.contain, slot?.style.width]).toEqual(['', ''])
  } finally {
    flushSync(() => root.unmount())
    host.renderer = null
    internal.setEngine(null)
  }
})
