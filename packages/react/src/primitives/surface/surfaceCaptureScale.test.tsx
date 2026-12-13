// @vitest-environment happy-dom
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createSurfaceStore, type SurfaceStore } from './surfaceHandle'
import { DEFAULT_PART } from './surfaceContext'
import { useSurfaceCaptureScale } from './surfaceCaptureScale'
import type { SurfaceSourceRuntime } from './surfaceSourceRuntime'

let container: HTMLDivElement

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
})

afterEach(() => {
  container.remove()
})

function scaledSource(initial: readonly [number, number]) {
  let scale = initial
  const recutListeners = new Set<() => void>()
  const source: Pick<SurfaceSourceRuntime['source'], 'rasterScale' | 'subscribeRecut'> = {
    rasterScale: () => scale,
    subscribeRecut: (listener) => {
      recutListeners.add(listener)
      return () => { recutListeners.delete(listener) }
    },
  }
  // SAFETY: the hook reaches only `runtime.source.rasterScale()` and
  // `runtime.source.subscribeRecut()`, so a stub carrying those two methods
  // stands in for the full runtime.
  const runtime = { source: source as SurfaceSourceRuntime['source'] } as SurfaceSourceRuntime
  return {
    runtime,
    recut(next: readonly [number, number]) {
      scale = next
      for (const listener of [...recutListeners]) listener()
    },
    listeners: () => recutListeners.size,
  }
}

function publish(store: SurfaceStore, runtime: SurfaceSourceRuntime) {
  store.publishPart(DEFAULT_PART, { id: DEFAULT_PART, runtime, live: false, size: [320, 220], captureRoot: null, pageRoot: null })
}

function renderReads(store: SurfaceStore) {
  const reads: unknown[] = []
  const root = createRoot(container)
  const Probe = () => {
    reads.push(useSurfaceCaptureScale(store.handle))
    return null
  }
  flushSync(() => root.render(createElement(Probe)))
  return { reads, unmount: () => flushSync(() => root.unmount()) }
}

it('reads null until the part has a source, then the source granted scale', () => {
  const store = createSurfaceStore('late')
  const probe = renderReads(store)
  expect(probe.reads).toEqual([null])
  flushSync(() => publish(store, scaledSource([2, 2]).runtime))
  expect(probe.reads.at(-1)).toEqual([2, 2])
  probe.unmount()
})

it('re-renders with each re-cut, and not when a re-cut keeps the scale', () => {
  const store = createSurfaceStore('recut')
  const source = scaledSource([2, 2])
  publish(store, source.runtime)
  const probe = renderReads(store)
  flushSync(() => source.recut([0.367, 0.533]))
  flushSync(() => source.recut([0.367, 0.533]))
  flushSync(() => source.recut([2, 2]))
  expect(probe.reads).toEqual([[2, 2], [0.367, 0.533], [2, 2]])
  probe.unmount()
  expect(source.listeners()).toBe(0)
})

it('follows a replacement source and leaves the one it replaced', () => {
  const store = createSurfaceStore('replaced')
  const first = scaledSource([1, 1])
  publish(store, first.runtime)
  const probe = renderReads(store)
  const second = scaledSource([1.5, 1.5])
  flushSync(() => publish(store, second.runtime))
  flushSync(() => first.recut([3, 3]))
  flushSync(() => second.recut([1.75, 1.75]))
  expect(probe.reads).toEqual([[1, 1], [1.5, 1.5], [1.75, 1.75]])
  expect(first.listeners()).toBe(0)
  probe.unmount()
})
