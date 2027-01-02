// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { batchHoldTransitions, pauseAnimations, setPageHeld } from '@munari/core'
import { batchDomHolds, runSurfaceDomHold } from './domHoldBatch'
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
})
