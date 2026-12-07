// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { observeElementSize } from './untransformedBox'

afterEach(() => {
  vi.unstubAllGlobals()
})

function observerDelivering(entry: Partial<ResizeObserverEntry>) {
  let deliver = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        // SAFETY: observeElementSize reads only borderBoxSize, which the partial entry sets or leaves out on purpose.
        deliver = () => callback([entry as ResizeObserverEntry], this)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  return () => deliver()
}

it('follows the border box size an entry reports', () => {
  const deliver = observerDelivering({ borderBoxSize: [{ inlineSize: 80.5, blockSize: 40 }] })
  const sizes: [number, number][] = []
  const stop = observeElementSize(document.createElement('div'), (w, h) => sizes.push([w, h]))
  deliver()
  stop()
  expect(sizes).toEqual([[80.5, 40]])
})

it('skips an entry that reports no border box size', () => {
  const deliver = observerDelivering({})
  const sizes: [number, number][] = []
  const stop = observeElementSize(document.createElement('div'), (w, h) => sizes.push([w, h]))
  expect(deliver).not.toThrow()
  stop()
  expect(sizes).toEqual([])
})
