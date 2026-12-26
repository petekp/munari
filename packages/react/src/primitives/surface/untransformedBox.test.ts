// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { observeElementSize, untransformedBox } from './untransformedBox'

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

it('measures a box in a browser without Typed OM', () => {
  vi.stubGlobal('CSSUnitValue', undefined)
  const element = document.createElement('div')
  element.style.cssText = 'box-sizing:content-box;width:80.5px;height:40px;padding:2px 3px;border:1px solid'
  document.body.append(element)
  expect(untransformedBox(element)).toEqual([88.5, 46])
  element.remove()
})

it('reports the box layout placed, not the rounded-down lengths of an entry', () => {
  vi.stubGlobal('CSSUnitValue', undefined)
  vi.stubGlobal('devicePixelRatio', 3)
  const deliver = observerDelivering({ borderBoxSize: [{ inlineSize: 80.5, blockSize: 100.828125 }] })
  const element = document.createElement('div')
  element.style.cssText = 'box-sizing:border-box;width:80.5px;height:100.833px'
  document.body.append(element)
  const sizes: [number, number][] = []
  const stop = observeElementSize(element, (w, h) => sizes.push([w, h]))
  deliver()
  stop()
  element.remove()
  expect(sizes).toEqual([[80.5, 302.5 / 3]])
})

it('skips an entry that reports no border box size', () => {
  const deliver = observerDelivering({})
  const sizes: [number, number][] = []
  const stop = observeElementSize(document.createElement('div'), (w, h) => sizes.push([w, h]))
  expect(deliver).not.toThrow()
  stop()
  expect(sizes).toEqual([])
})
