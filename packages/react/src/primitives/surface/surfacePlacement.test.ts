// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { watchSurfacePlacement } from './surfacePlacement'

interface Trap { readonly report: (ratio: number) => void; readonly threshold: readonly number[]; disconnected: boolean }
const traps: Trap[] = []

class FakeIntersectionObserver {
 readonly trap: Trap
 constructor(callback: (entries: IntersectionObserverEntry[]) => void, options: IntersectionObserverInit) {
  const box = new DOMRect(0, 0, 10, 10)
  const report = (ratio: number) => {
   const entry: IntersectionObserverEntry = { intersectionRatio: ratio, isIntersecting: ratio > 0, boundingClientRect: box, intersectionRect: box, rootBounds: null, target: document.body, time: performance.now() }
   callback([entry])
  }
  this.trap = { report, threshold: [options.threshold ?? 0].flat(), disconnected: false }
  traps.push(this.trap)
 }
 observe() {}
 disconnect() { this.trap.disconnected = true }
}
class FakeResizeObserver { observe() {} disconnect() {} }
class FakeKeyframeEffect {
 constructor(readonly target: Element, private readonly keyframes: Keyframe[]) {}
 getKeyframes() { return this.keyframes }
}

function stubObservers(animations: () => unknown[] = () => []) {
 traps.length = 0
 vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
 vi.stubGlobal('ResizeObserver', FakeResizeObserver)
 vi.stubGlobal('KeyframeEffect', FakeKeyframeEffect)
 Object.defineProperty(document, 'getAnimations', { configurable: true, value: animations })
}

async function settle() {
 for (let frame = 0; frame < 6; frame++) await vi.advanceTimersToNextFrame()
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren() })

it('shares element reads and stops its frame observer with its last subscriber', async () => {
 vi.useFakeTimers()
 stubObservers()
 const element = document.createElement('div'), changed = vi.fn()
 let top = 20
 const read = vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() => new DOMRect(10, top, 120, 80))
 const first = watchSurfacePlacement([() => element], changed), second = watchSurfacePlacement([() => element], changed)
 await vi.advanceTimersToNextFrame()
 expect(read).toHaveBeenCalledTimes(1); expect(changed).toHaveBeenCalledTimes(2)
 await vi.advanceTimersToNextFrame()
 expect(read).toHaveBeenCalledTimes(2); expect(changed).toHaveBeenCalledTimes(2)
 top = 70
 await vi.advanceTimersToNextFrame()
 expect(changed).toHaveBeenCalledTimes(4)
 first(); second()
 expect(vi.getTimerCount()).toBe(0)
})

it('keeps one frame loop when a callback registers another observer', async () => {
 vi.useFakeTimers()
 stubObservers()
 const element = document.createElement('div')
 const read = vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 10, 10))
 let second: (() => void) | undefined
 const first = watchSurfacePlacement([() => element], () => { second ??= watchSurfacePlacement([() => element], () => {}) })
 try {
  await vi.advanceTimersToNextFrame()
  expect(vi.getTimerCount()).toBe(1)
  await vi.advanceTimersToNextFrame()
  expect(read).toHaveBeenCalledTimes(2)
 } finally { first(); second?.() }
 expect(vi.getTimerCount()).toBe(0)
})

it('detects clipping changes without a change to the content rectangle', async () => {
 vi.useFakeTimers()
 stubObservers()
 const element = document.createElement('div'), changed = vi.fn()
 let clip = ''
 const stop = watchSurfacePlacement([() => element], changed, () => clip)
 try {
  await vi.advanceTimersToNextFrame(); changed.mockClear()
  clip = 'polygon(0px 0px, 10px 0px, 10px 5px, 0px 5px)'
  await vi.advanceTimersToNextFrame(); expect(changed).toHaveBeenCalledTimes(1)
  await vi.advanceTimersToNextFrame(); expect(changed).toHaveBeenCalledTimes(1)
 } finally { stop() }
})

it('reports a watch that throws and keeps sampling the others', async () => {
 vi.useFakeTimers()
 stubObservers()
 const reported = vi.fn()
 vi.stubGlobal('reportError', reported)
 const element = document.createElement('div'), changed = vi.fn(), failure = new Error('watch failed')
 let top = 0
 vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top, 10, 10))
 const failing = watchSurfacePlacement([() => element], () => { throw failure })
 const healthy = watchSurfacePlacement([() => element], changed)
 try {
  await vi.advanceTimersToNextFrame()
  expect(reported).toHaveBeenCalledWith(failure)
  expect(changed).toHaveBeenCalledTimes(1)
  top = 40
  await vi.advanceTimersToNextFrame()
  expect(changed).toHaveBeenCalledTimes(2)
 } finally { failing(); healthy() }
 expect(vi.getTimerCount()).toBe(0)
})

it('requests no frame once boxes stop moving, and reports a move a trap sees in the same callback', async () => {
 vi.useFakeTimers()
 stubObservers()
 const element = document.body.appendChild(document.createElement('div')), changed = vi.fn()
 let top = 20
 vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() => new DOMRect(10, top, 120, 80))
 const stop = watchSurfacePlacement([() => element], changed)
 try {
  await settle()
  expect(vi.getTimerCount()).toBe(0)
  expect(traps).toHaveLength(2)
  const [trap] = traps
  if (!trap) throw new Error('no trap armed at rest')
  trap.report(0.5)
  const armed = traps.at(-1)
  expect(armed?.threshold).toEqual([0.5, expect.any(Number)])
  changed.mockClear()
  top = 21
  armed?.report(0.6)
  expect(changed).toHaveBeenCalledTimes(1)
  expect(traps.every(each => each.disconnected)).toBe(true)
  expect(vi.getTimerCount()).toBe(1)
 } finally { stop() }
})

it('wakes for a style change on an ancestor, and not after the last watch stops', async () => {
 vi.useFakeTimers()
 stubObservers()
 const parent = document.body.appendChild(document.createElement('div'))
 const element = parent.appendChild(document.createElement('div'))
 vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 50, 50))
 const stop = watchSurfacePlacement([() => element], () => {})
 await settle()
 expect(vi.getTimerCount()).toBe(0)
 parent.style.transform = 'scale(0.5)'
 await Promise.resolve()
 expect(vi.getTimerCount()).toBe(1)
 await settle()
 stop()
 parent.style.transform = 'scale(0.25)'
 await Promise.resolve()
 expect(vi.getTimerCount()).toBe(0)
})

it('keeps sampling while an ancestor runs an animation that can move it, and rests beside one that only paints', async () => {
 vi.useFakeTimers()
 const parent = document.body.appendChild(document.createElement('div'))
 const element = parent.appendChild(document.createElement('div'))
 vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 50, 50))
 let keyframes: Keyframe[] = [{ transform: 'translateX(0px)' }, { transform: 'translateX(40px)' }]
 stubObservers(() => [{ playState: 'running', timeline: document.timeline, effect: new FakeKeyframeEffect(parent, keyframes) }])
 const stop = watchSurfacePlacement([() => element], () => {})
 try {
  await settle()
  expect(vi.getTimerCount()).toBe(1)
  keyframes = [{ opacity: 0 }, { opacity: 1 }]
  await settle()
  expect(vi.getTimerCount()).toBe(0)
 } finally { stop() }
})
