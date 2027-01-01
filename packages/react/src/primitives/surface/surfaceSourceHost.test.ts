// @vitest-environment happy-dom
// Source ownership — each host retains its DOM and releases its own publication.
// Duplicate names are invalid, but removing either duplicate must recover
// without rebuilding the survivor. The 2026-09-07 regression covered both
// removal orders, including Strict Mode's setup/cleanup cycle.

import { Fragment, StrictMode, createElement, use, useLayoutEffect, useSyncExternalStore, type ReactElement } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { surfaceChromeElement } from './surfaceChromeElement'
import { createSurfaceStore, type SurfaceStore } from './surfaceHandle'
import { SurfacePart } from './SurfacePart'
import { useSurfaceRefresh } from './surfaceStoreHooks'
import type { SurfaceHandle } from './surfaceHandle'
import { SurfaceHandleContext, SurfaceRootContext, useSurfacePart, type SurfacePartValue, type SurfaceRootValue } from './surfaceContext'
import { resetSurfaceHosts, surfaceHost, type SurfaceHost } from './surfaceHostRegistry'

describe('surface chrome element', () => {
  it('reads the one authored React root rather than its square capture container', () => {
    const capture = document.createElement('div')
    const card = document.createElement('article')
    capture.appendChild(card)
    expect(surfaceChromeElement(capture, false)).toBe(card)
  })

  it('keeps the container when React authored several roots', () => {
    const capture = document.createElement('div')
    capture.append(document.createElement('article'), document.createElement('aside'))
    expect(surfaceChromeElement(capture, false)).toBe(capture)
  })

  it('measures an adopted element itself', () => {
    const adopted = document.createElement('article')
    adopted.appendChild(document.createElement('button'))
    expect(surfaceChromeElement(adopted, true)).toBe(adopted)
  })
})

interface StubCaptureCanvas extends HTMLCanvasElement {
  requestPaint(): void
  onpaint: (() => void) | null
  layoutSubtree: boolean
}

function SourcePortals({ host }: { host: SurfaceHost }) {
  const sources = useSyncExternalStore(host.subscribeSources, host.sources, host.sources)
  return sources.map(entry => createPortal(entry.content, entry.container, entry.key))
}

describe('duplicate source host recovery', () => {
  const roots: Root[] = []

  beforeEach(() => {
    class Context2D { drawElementImage() {} }
    vi.stubGlobal('CanvasRenderingContext2D', Context2D)
    // SAFETY: these are the three HTML-in-canvas properties consumed by the source;
    // happy-dom supplies the canvas and DOM lifecycle, but no rasterizer.
    const prototype = HTMLCanvasElement.prototype as StubCaptureCanvas
    prototype.requestPaint = () => {}
    prototype.onpaint = null
    prototype.layoutSubtree = false
    const context = { setTransform() {}, clearRect() {}, drawElementImage() {} }
    // SAFETY: the source requests only 2D and calls these three methods.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (id => id === '2d' ? context : null) as typeof HTMLCanvasElement.prototype.getContext,
    )
  })

  afterEach(() => {
    for (const root of roots.splice(0)) flushSync(() => root.unmount())
    resetSurfaceHosts()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  function fixture(
    wiring: 'page' | 'canvas',
    strict: boolean,
    duplicate: boolean,
    source?: (name: string) => ReactElement,
    refreshContent?: (name: string) => void,
  ) {
    const store = createSurfaceStore('recovery')
    const host = surfaceHost('recovery')
    const errors: Error[] = []
    store.setCallbacks({ onError: error => errors.push(error) })
    const rootValue: SurfaceRootValue = {
      store, handle: store.handle, host, canvasId: host.id, name: store.name,
      instanceId: 'same-root', wiring, controllerActive: true,
      effects: [],
      reportMeasuredSize() {},
      measuredSize: () => null,
      partRuntime: id => store.part(id)?.runtime ?? null,
    }
    const observed = new Map<string, SurfacePartValue>()
    const mounts = new Map<string, number>()
    function Content({ name }: { name: string }) {
      useLayoutEffect(() => {
        mounts.set(name, (mounts.get(name) ?? 0) + 1)
      }, [name])
      return createElement('input', { 'data-owner': name, defaultValue: name })
    }
    function ReadPart({ name }: { name: string }) {
      const part = useSurfacePart('ReadPart')
      useLayoutEffect(() => { observed.set(name, part) }, [name, part])
      return null
    }
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    const render = (names: readonly string[], size: [number, number] = [200, 100]) => flushSync(() => root.render(
      createElement(strict ? StrictMode : Fragment, null,
        createElement(SourcePortals, { host }),
        createElement(SurfaceRootContext, { value: rootValue },
          names.map(name => createElement(SurfacePart, {
            key: name,
            name: duplicate ? 'panel' : name,
            size,
            resolution: 1,
            source: source ? source(name) : createElement(Content, { name }),
            refreshContent: refreshContent ? () => refreshContent(name) : undefined,
          }, createElement(ReadPart, { name }))),
        ),
      ),
    ))
    return { store, host, observed, mounts, errors, render }
  }

  const cases = (['page', 'canvas'] as const).flatMap(wiring =>
    [false, true].flatMap(strict => (['first', 'last'] as const).map(removed => ({ wiring, strict, removed }))),
  )

  it.each(cases)('keeps the survivor after $removed leaves ($wiring, strict=$strict)', async ({ wiring, strict, removed }) => {
    const test = fixture(wiring, strict, true)
    test.render(['first', 'last'])
    await new Promise<void>(resolve => queueMicrotask(resolve))
    expect(test.errors.some(error => error.message.includes('two parts named "panel"'))).toBe(true)

    const survivor = removed === 'first' ? 'last' : 'first'
    const part = test.observed.get(survivor)
    if (!part || !part.runtime || !part.captureRoot) throw new Error('The surviving source is not ready')
    const input = part.captureRoot.querySelector('input')
    expect(input).toBeInstanceOf(HTMLInputElement)
    const sourceId = part.runtime.source.sourceId
    const texture = part.runtime.texture()
    const mounts = test.mounts.get(survivor)
    if (!input) throw new Error('The surviving source has no input')
    input.value = 'edited before removing duplicate'
    if (wiring === 'canvas') expect(test.host.sources()).toHaveLength(2)

    test.render([survivor])
    const publication = test.store.part('panel')
    if (!publication || !publication.runtime || !publication.captureRoot) throw new Error('The surviving source was unpublished')
    expect(publication.runtime).toBe(part.runtime)
    expect(publication.runtime.source.sourceId).toBe(sourceId)
    expect(publication.runtime.texture()).toBe(texture)
    expect(publication.size).toEqual([200, 100])
    expect(publication.captureRoot.querySelector('input')).toBe(input)
    expect(input.value).toBe('edited before removing duplicate')
    expect(test.mounts.get(survivor)).toBe(mounts)
    if (wiring === 'canvas') {
      expect(test.host.sources()).toHaveLength(1)
      expect(test.host.sources()[0]?.container).toBe(publication.captureRoot)
    }

    test.render([])
    expect(test.store.parts()).toEqual([])
    expect(test.host.sources()).toEqual([])
  })

  it('refreshes every live part through context or an explicit handle and releases removed source owners', () => {
    let surface: SurfaceHandle | undefined
    const prepared = new Map<string, HTMLElement>()
    const changes = new Map<string, number>()
    const refreshers = new Map<string, () => void>()
    function RefreshButton({ name }: { name: string }) {
      const refresh = useSurfaceRefresh(name === 'first' ? surface : undefined)
      refreshers.set(name, refresh)
      return createElement('button', { onClick: refresh }, name)
    }
    const refreshContent = (name: string) => {
      const node = prepared.get(name)
      if (!node) throw new Error('The source was not prepared')
      const count = (changes.get(name) ?? 0) + 1
      changes.set(name, count)
      node.textContent = `${name} refreshed ${count}`
    }
    const external = fixture('page', true, false, undefined, refreshContent)
    const test = fixture('page', true, false, name => createElement(RefreshButton, { name }), refreshContent)
    surface = external.store.handle
    const prototype = HTMLCanvasElement.prototype
    Object.defineProperty(prototype, 'requestPaint', {
      configurable: true,
      value(this: HTMLCanvasElement & { onpaint?: (() => void) | null }) { this.onpaint?.() },
    })
    external.render(['external'])
    test.render(['first', 'last'])
    const first = test.observed.get('first'), last = test.observed.get('last')
    if (!first?.runtime || !last?.runtime || !first.captureRoot || !last.captureRoot) throw new Error('Both sources must publish')
    const firstButton = first.captureRoot.querySelector('button'), lastButton = last.captureRoot.querySelector('button')
    if (!firstButton || !lastButton) throw new Error('Both sources need refresh controls')
    const firstNode = document.createElement('span'), lastNode = document.createElement('span'), externalNode = document.createElement('span')
    first.captureRoot.append(firstNode)
    last.captureRoot.append(lastNode)
    prepared.set('first', firstNode)
    prepared.set('last', lastNode)
    prepared.set('external', externalNode)
    const explicitRefresh = refreshers.get('first'), contextRefresh = refreshers.get('last')
    test.render(['first', 'last'])
    expect(refreshers.get('first')).toBe(explicitRefresh)
    expect(refreshers.get('last')).toBe(contextRefresh)
    const firstPaint = first.runtime.source.paintCount(), lastPaint = last.runtime.source.paintCount()

    lastButton.click()
    expect(firstNode.textContent).toBe('first refreshed 1')
    expect(lastNode.textContent).toBe('last refreshed 1')
    expect(first.runtime.source.paintCount()).toBe(firstPaint + 1)
    expect(last.runtime.source.paintCount()).toBe(lastPaint + 1)
    firstButton.click()
    expect(firstNode.textContent).toBe('first refreshed 1')
    expect(lastNode.textContent).toBe('last refreshed 1')
    expect(externalNode.textContent).toBe('external refreshed 1')

    test.render(['last'])
    lastButton.click()
    expect(firstNode.textContent).toBe('first refreshed 1')
    expect(lastNode.textContent).toBe('last refreshed 2')
    expect(test.store.parts()).toHaveLength(1)
    test.render([])
    test.store.refresh()
    expect(lastNode.textContent).toBe('last refreshed 2')
    expect(test.store.parts()).toEqual([])
    external.render([])
    external.store.refresh()
    expect(externalNode.textContent).toBe('external refreshed 1')
  })

  it.each(['page', 'canvas'] as const)('preserves unique parts when a sibling leaves (%s)', (wiring) => {
    const test = fixture(wiring, false, false)
    test.render(['first', 'last'])
    const last = test.store.part('last')
    if (!last?.runtime || !last.captureRoot) throw new Error('The retained part did not publish its source')
    test.render(['last'])
    expect(test.store.part('first')).toBeNull()
    expect(test.store.part('last')?.runtime).toBe(last.runtime)
    expect(test.store.part('last')?.captureRoot).toBe(last.captureRoot)
  })

  it('publishes a part’s new value before retiring the one it replaces', () => {
    const test = fixture('page', false, false)
    const events: string[] = []
    const publishPart = test.store.publishPart.bind(test.store)
    vi.spyOn(test.store, 'publishPart').mockImplementation((id, value) => {
      const label = value.size.join('x')
      events.push(`publish ${label}`)
      const retire = publishPart(id, value)
      return () => {
        events.push(`retire ${label}`)
        retire()
      }
    })
    test.render(['panel'], [200, 100])
    events.length = 0
    test.render(['panel'], [240, 100])
    expect(events).toEqual(['publish 240x100', 'retire 200x100'])
  })

  // Source content renders into its capture container, outside the Surface's
  // React tree, so it reaches its Surface only through the context the host
  // wraps around it.
  it.each(['page', 'canvas'] as const)('gives %s-wired source content its own Surface', (wiring) => {
    const seen: (SurfaceStore | undefined)[] = []
    function ReadSurface() {
      seen.push(use(SurfaceHandleContext)?.store)
      return null
    }
    const test = fixture(wiring, false, false, () => createElement(ReadSurface))
    test.render(['panel'])
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.at(-1)).toBe(test.store)
  })
})
