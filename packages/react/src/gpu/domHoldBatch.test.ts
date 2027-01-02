// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { batchHoldTransitions, pauseAnimations, setPageHeld, type DomTextureSource } from '@munari/core'
import { batchDomHolds, runSurfaceDomHold } from './domHoldBatch'
import { applyMoveRetained, prepareMoveRetained } from '../primitives/retainedMove'
import { createSurfaceHoldState } from './surfaceResources'
import { asGpu } from './gpuTestDoubles'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'
import { createGpuHost } from './host'

function makeAnimation(playState: Animation['playState']): Animation {
  let state = playState
  return asGpu<Animation>({
    get playState() { return state },
    pause: vi.fn(() => { state = 'paused' }),
  })
}

function makeFakeSurface(pageEl: HTMLDivElement, liveRoot: HTMLDivElement, captureRoot: HTMLDivElement, onHold?: () => void) {
  const host = createGpuHost()
  const props = asGpu<SurfaceRuntime<unknown>['props']>({
    exclusive: true,
    explicitSize: [200, 100],
    size: [200, 100],
    resolution: 'auto',
    pageEl,
    holdEl: pageEl,
    placeEl: pageEl,
    liveRoot,
    effectiveLive: false,
  })
  const surface = asGpu<SurfaceRuntime<unknown>>({
    id: Math.random().toString(36).slice(2),
    crossing: asGpu<SurfaceRuntime<unknown>['crossing']>({ phase: 'gl', ramp: 1 }),
    pageHeld: false,
    resting: false,
    source: null,
    copy: null,
    hold: createSurfaceHoldState(),
    gpu: asGpu<SurfaceRuntime<unknown>['gpu']>({ shownReadAt: null }),
    inputs: asGpu<SurfaceRuntime<unknown>['inputs']>({
      host,
      captureRoot,
      props,
    }),
    props,
    syncCaptureBody: vi.fn(() => { onHold?.() }),
  })
  return surface
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('DOM hold batching and Astra QA regressions', () => {
  it('isolates a throwing hold so subsequent Surfaces still transition', async () => {
    const mk = () => {
      const pageEl = document.createElement('div')
      const liveRoot = document.createElement('div')
      const captureRoot = document.createElement('div')
      pageEl.appendChild(liveRoot)
      document.body.appendChild(pageEl)
      document.body.appendChild(captureRoot)
      return { pageEl, liveRoot, captureRoot }
    }
    const a = mk()
    const b = mk()
    const c = mk()
    const applied: string[] = []
    const hadReportError = 'reportError' in globalThis
    const prevReportError = globalThis.reportError
    const errorSpy = vi.fn()
    globalThis.reportError = errorSpy
    try {
      const sa = makeFakeSurface(a.pageEl, a.liveRoot, a.captureRoot, () => applied.push('a'))
      const sb = makeFakeSurface(b.pageEl, b.liveRoot, b.captureRoot, () => { throw new Error('boom') })
      const sc = makeFakeSurface(c.pageEl, c.liveRoot, c.captureRoot, () => applied.push('c'))
      batchDomHolds(() => {
        runSurfaceDomHold(sa, () => {})
        runSurfaceDomHold(sb, () => {})
        runSurfaceDomHold(sc, () => {})
      })
      expect(applied).toEqual(['a', 'c'])
      expect(c.liveRoot.parentElement).toBe(c.captureRoot)
      await Promise.resolve()
      expect(errorSpy).toHaveBeenCalledTimes(1)
    } finally {
      if (hadReportError) globalThis.reportError = prevReportError
      else Reflect.deleteProperty(globalThis, 'reportError')
    }
  })

  it('skips animations that stopped running before pauseAnimations executes', () => {
    const stillRunning = makeAnimation('running')
    const pausedByBlur = makeAnimation('paused')
    const cancelled = makeAnimation('idle')
    const held = pauseAnimations([stillRunning, pausedByBlur, cancelled])
    expect(held).toEqual([stillRunning])
    expect(stillRunning.pause).toHaveBeenCalledTimes(1)
    expect(pausedByBlur.pause).not.toHaveBeenCalled()
    expect(cancelled.pause).not.toHaveBeenCalled()
  })

  it('settles transitions before restoring focus when releasing inside batchHoldTransitions', () => {
    const pageEl = document.createElement('div')
    const btn = document.createElement('button')
    pageEl.appendChild(btn)
    document.body.appendChild(pageEl)
    btn.focus()

    const order: string[] = []
    const finish = vi.fn(() => order.push('finish'))
    const origFocus = btn.focus.bind(btn)
    btn.focus = (opts?: FocusOptions) => {
      order.push('focus')
      origFocus(opts)
    }
    const fakeTransition = asGpu<CSSTransition>({
      transitionProperty: 'visibility',
      effect: asGpu<KeyframeEffect>({ target: pageEl }),
      finish,
    })
    Object.defineProperty(pageEl, 'getAnimations', {
      configurable: true,
      value: vi.fn(() => {
        order.push('query')
        return [fakeTransition]
      }),
    })

    const owner = {}
    setPageHeld(pageEl, owner, true)
    order.length = 0
    batchHoldTransitions(() => {
      setPageHeld(pageEl, owner, false)
    })
    const finishIdx = order.indexOf('finish')
    const focusIdx = order.indexOf('focus')
    expect(finishIdx).toBeGreaterThanOrEqual(0)
    expect(focusIdx).toBeGreaterThan(finishIdx)
  })

  it('A6 #1: re-reads running animations on later cards after an earlier card writes', () => {
    const mk = () => {
      const pageEl = document.createElement('div')
      const liveRoot = document.createElement('div')
      const captureRoot = document.createElement('div')
      pageEl.appendChild(liveRoot)
      document.body.appendChild(pageEl)
      document.body.appendChild(captureRoot)
      return { pageEl, liveRoot, captureRoot }
    }
    const a = mk()
    const b = mk()
    const lateAnim = makeAnimation('running')
    let aWrote = false
    Object.defineProperty(a.liveRoot, 'getAnimations', { configurable: true, value: () => [] })
    Object.defineProperty(b.liveRoot, 'getAnimations', {
      configurable: true,
      value: () => (aWrote ? [lateAnim] : []),
    })
    const sa = makeFakeSurface(a.pageEl, a.liveRoot, a.captureRoot, () => { aWrote = true })
    const sb = makeFakeSurface(b.pageEl, b.liveRoot, b.captureRoot)
    batchDomHolds(() => {
      runSurfaceDomHold(sa, () => {})
      runSurfaceDomHold(sb, () => {})
    })
    expect(lateAnim.pause).toHaveBeenCalledTimes(1)
  })

  it('A6 #2: does not rewind scroll shifted by earlier batch writes during moveBefore', () => {
    const parent = document.createElement('div')
    const node = document.createElement('div')
    const input = document.createElement('input')
    node.appendChild(input)
    parent.appendChild(node)
    document.body.appendChild(parent)
    input.focus()

    let scrollTop = 100
    Object.defineProperty(parent, 'scrollTop', { configurable: true, get: () => scrollTop, set: (v: number) => { scrollTop = v } })
    const scrollTo = vi.fn(({ top }: ScrollToOptions) => { if (top !== undefined) scrollTop = top })
    Object.defineProperty(parent, 'scrollTo', { configurable: true, value: scrollTo })
    const prevMoveBefore = Object.getOwnPropertyDescriptor(Element.prototype, 'moveBefore')
    Object.defineProperty(Element.prototype, 'moveBefore', { configurable: true, value: vi.fn() })
    try {
      const prepared = prepareMoveRetained(node, parent)
      expect(prepared).not.toBeNull()
      // Simulate Card A's write scrolling parent before Card B applies.
      scrollTop = 240
      applyMoveRetained(node, parent, prepared)
      expect(scrollTop).toBe(240)
      expect(scrollTo).not.toHaveBeenCalled()
    } finally {
      if (prevMoveBefore) Object.defineProperty(Element.prototype, 'moveBefore', prevMoveBefore)
      else Reflect.deleteProperty(Element.prototype, 'moveBefore')
    }
  })

  it('A6 #3: does not re-insert a node detached between prepare and apply', () => {
    const parent = document.createElement('div')
    const node = document.createElement('div')
    parent.appendChild(node)
    document.body.appendChild(parent)
    const prevMoveBefore = Object.getOwnPropertyDescriptor(Element.prototype, 'moveBefore')
    Object.defineProperty(Element.prototype, 'moveBefore', { configurable: true, value: vi.fn() })
    try {
      const prepared = prepareMoveRetained(node, parent)
      expect(prepared).not.toBeNull()
      node.remove()
      applyMoveRetained(node, parent, prepared)
      expect(node.isConnected).toBe(false)
      expect(parent.children.length).toBe(0)
    } finally {
      if (prevMoveBefore) Object.defineProperty(Element.prototype, 'moveBefore', prevMoveBefore)
      else Reflect.deleteProperty(Element.prototype, 'moveBefore')
    }
  })

  it('A6 #4: flushes queued outer visibility transitions before restoring focus', () => {
    const outer = document.createElement('div')
    const inner = document.createElement('div')
    const btn = document.createElement('button')
    inner.appendChild(btn)
    outer.appendChild(inner)
    document.body.appendChild(outer)
    btn.focus()

    const order: string[] = []
    const outerFinish = vi.fn(() => order.push('outer-finish'))
    const origFocus = btn.focus.bind(btn)
    btn.focus = (opts?: FocusOptions) => { order.push('focus'); origFocus(opts) }
    Object.defineProperty(outer, 'getAnimations', {
      configurable: true,
      value: () => [asGpu<CSSTransition>({ transitionProperty: 'visibility', effect: asGpu<KeyframeEffect>({ target: outer }), finish: outerFinish })],
    })
    Object.defineProperty(inner, 'getAnimations', { configurable: true, value: () => [] })

    const ownerA = {}
    const ownerB = {}
    setPageHeld(outer, ownerA, true)
    setPageHeld(inner, ownerB, true)
    order.length = 0
    batchHoldTransitions(() => {
      setPageHeld(outer, ownerA, false)
      setPageHeld(inner, ownerB, false)
    })
    expect(order.indexOf('outer-finish')).toBeGreaterThanOrEqual(0)
    expect(order.indexOf('focus')).toBeGreaterThan(order.indexOf('outer-finish'))
  })

  it('A6 #5: re-reads auto capture scale after all holds in the batch apply', () => {
    const mk = () => {
      const pageEl = document.createElement('div')
      const liveRoot = document.createElement('div')
      const captureRoot = document.createElement('div')
      pageEl.appendChild(liveRoot)
      document.body.appendChild(pageEl)
      document.body.appendChild(captureRoot)
      return { pageEl, liveRoot, captureRoot }
    }
    const a = mk()
    const b = mk()
    let bScale = 1
    let currentSourceScale = 1
    const setScale = vi.fn((next: number) => { currentSourceScale = next })
    const sa = makeFakeSurface(a.pageEl, a.liveRoot, a.captureRoot)
    const sb = makeFakeSurface(b.pageEl, b.liveRoot, b.captureRoot)
    sb.source = asGpu<DomTextureSource>({ scale: () => currentSourceScale, setScale, repaint: vi.fn() })
    b.pageEl.style.width = '200px'
    b.pageEl.style.height = '100px'
    b.pageEl.style.boxSizing = 'border-box'
    b.pageEl.getBoundingClientRect = () => new DOMRect(0, 0, 200 * bScale, 100 * bScale)
    // Simulate :has([data-munari-held]) doubling B's displayed scale once A writes.
    sa.syncCaptureBody = vi.fn(() => { bScale = 2 })

    batchDomHolds(() => {
      runSurfaceDomHold(sb, () => {})
      runSurfaceDomHold(sa, () => {})
    })
    expect(currentSourceScale).toBe(2)
    expect(setScale).toHaveBeenCalledWith(2)
  })
})
