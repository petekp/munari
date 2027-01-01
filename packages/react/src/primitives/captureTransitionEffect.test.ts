// @vitest-environment happy-dom
//
// Capture transition runner regression tests.
//
// Guards the real `createCaptureTransition` + `createCaptureTransitionRunner`
// + `connectCapture` path against re-entrant callbacks, throwing hooks,
// cover-draw rejections, and both 1 s timeout bounds (decisions.md #25, #77).
// The bounded schedule explorer lives in `captureTransitionEffectExplorer.test.ts`.

import { act, createElement as h, useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { captureTransitionQueue, createCaptureTransition, QUEUED_REQUEST_LIMIT_MS } from './captureTransition'
import {
  CAPTURE_REQUEST_LIMIT_MS,
  createCaptureTransitionRunner,
  type CaptureTransitionEffect,
} from './captureTransitionEffect'
import {
  connectedTarget,
  flushMicrotasks,
  flushRafs,
  makeCoverRenderer,
  makeFakeEngine,
  makeUploader,
  snapshot,
} from './captureTransitionEffectTestHarness'

describe('capture transition runner', () => {
  let reducedMotion = false
  let rafQueue: FrameRequestCallback[] = []
  let rafId = 1
  const reported: Error[] = []

  beforeEach(() => {
    reducedMotion = false
    rafQueue = []
    rafId = 1
    reported.length = 0
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({
      matches: reducedMotion,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }))
    vi.stubGlobal('reportError', (error: Error) => reported.push(error))
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb)
      return rafId++
    })
    vi.stubGlobal('cancelAnimationFrame', () => {})
  })

  afterEach(() => {
    setCaptureEngine(null)
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  it('does not rerun a drained update or drop a new update when accept() calls finish() and returns skip', () => {
    const fake = makeFakeEngine()
    setCaptureEngine(fake.engine)
    const transition = createCaptureTransition()
    const applied: string[] = []
    let didFinish = false
    const effect: CaptureTransitionEffect<void> = {
      accept: () => {
        if (!didFinish) {
          didFinish = true
          transition.finish()
          transition.start(connectedTarget(), () => applied.push('C'))
        }
        return 'skip'
      },
      finish() {},
    }
    const runner = createCaptureTransitionRunner(transition, { current: effect }, () => {})
    const disconnect = runner.connect()
    const uploader = makeUploader()

    transition.start(connectedTarget(), () => applied.push('A'))
    transition.start(connectedTarget(), () => applied.push('B'))
    runner.frame(uploader)
    expect(applied).toEqual(['A', 'B'])

    runner.frame(uploader)
    expect(applied).toEqual(['A', 'B', 'C'])
    disconnect()
  })

  it('aborts the returned run and does not rerun A when accept() calls finish()', () => {
    const fake = makeFakeEngine()
    setCaptureEngine(fake.engine)
    const transition = createCaptureTransition()
    const applied: string[] = []
    let aborts = 0
    let readies = 0
    const effect: CaptureTransitionEffect<void> = {
      accept: () => {
        transition.finish()
        return {
          before: snapshot('before'),
          copy() {},
          ready: () => { readies += 1 },
          abort: () => { aborts += 1 },
        }
      },
      finish() {},
    }
    const runner = createCaptureTransitionRunner(transition, { current: effect }, () => {})
    const disconnect = runner.connect()

    transition.start(connectedTarget(), () => applied.push('A'))
    transition.start(connectedTarget(), () => applied.push('B'))
    runner.frame(makeUploader())

    expect(applied).toEqual(['A', 'B'])
    expect(aborts).toBe(1)
    expect(readies).toBe(0)
    expect(fake.created).toHaveLength(0)
    disconnect()
  })

  it('reports an exception from effect.finish() and still drains every queued update in order', async () => {
    const transition = createCaptureTransition()
    const failure = new Error('effect.finish failed')
    const applied: string[] = []
    transition[captureTransitionQueue].connect({
      wake() {},
      finish: () => { throw failure },
      dispose() {},
    })
    transition.start(connectedTarget(), () => applied.push('A'))
    transition.start(connectedTarget(), () => applied.push('B'))

    transition.finish()
    await flushMicrotasks()

    expect(applied).toEqual(['A', 'B'])
    expect(reported).toEqual([failure])
  })

  it('reports an exception from next.dispose() during nested settle() and still runs all updates', async () => {
    const transition = createCaptureTransition()
    const failure = new Error('nested dispose failed')
    const applied: string[] = []
    let disconnect = () => {}
    disconnect = transition[captureTransitionQueue].connect({
      wake() {},
      finish: () => {
        transition.start(document.createElement('div'), () => applied.push('nested'))
        disconnect()
      },
      dispose: () => { throw failure },
    })
    transition.start(connectedTarget(), () => applied.push('A'))
    transition.finish()
    await flushMicrotasks()

    expect(applied).toEqual(['A', 'nested'])
    expect(reported).toEqual([failure])
  })

  it.each(['before', 'after', 'after-hook'] as const)('stops cleanly with one abort when %s calls finish()', async (point) => {
    const fake = makeFakeEngine()
    setCaptureEngine(fake.engine)
    const transition = createCaptureTransition()
    const applied: string[] = []
    let aborts = 0
    let readies = 0
    let finishedOnce = false
    const effect: CaptureTransitionEffect<void> = {
      accept: () => ({
        before: snapshot('before'),
        after: () => {
          if (point === 'after-hook' && !finishedOnce) {
            finishedOnce = true
            transition.finish()
          }
          return snapshot('after')
        },
        copy(_frame, side) {
          if (side === point && !finishedOnce) {
            finishedOnce = true
            transition.finish()
          }
        },
        ready: () => { readies += 1 },
        abort: () => { aborts += 1 },
      }),
      finish() {},
    }
    const runner = createCaptureTransitionRunner(transition, { current: effect }, () => {})
    const disconnect = runner.connect()
    const uploader = makeUploader()
    const goodCover = makeCoverRenderer({})

    transition.start(connectedTarget(), () => applied.push('A'))
    runner.frame(uploader)
    fake.created[0]?.publish()
    flushRafs(rafQueue)
    runner.frame(uploader)

    if (point !== 'before') {
      goodCover.drive(runner.cover)
      await flushMicrotasks()
      if (point === 'after') {
        runner.frame(uploader)
        fake.created[1]?.publish()
        flushRafs(rafQueue)
        runner.frame(uploader)
      }
    }

    expect(applied).toEqual(['A'])
    expect(aborts).toBe(1)
    expect(readies).toBe(0)
    expect(fake.created.every(source => source.isDisposed())).toBe(true)
    disconnect()
  })

  it('runs a layout-effect update started during flushSync and captures the committed DOM for after()', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const fake = makeFakeEngine()
    setCaptureEngine(fake.engine)
    const transition = createCaptureTransition()
    const applied: string[] = []
    let capturedAfterText = ''
    let bump = () => {}
    const hostDiv = connectedTarget()
    function Probe() {
      const [value, setValue] = useState('old')
      bump = () => setValue('new')
      useLayoutEffect(() => {
        if (value === 'new') transition.start(hostDiv, () => applied.push('layout'))
      }, [value])
      return h('span', { id: 'probe' }, value)
    }
    const root = createRoot(hostDiv)
    act(() => root.render(h(Probe)))

    let readies = 0
    const effect: CaptureTransitionEffect<void> = {
      accept: () => ({
        before: snapshot(hostDiv.textContent ?? ''),
        after: () => {
          capturedAfterText = hostDiv.textContent ?? ''
          return snapshot(capturedAfterText)
        },
        copy() {},
        ready: () => { readies += 1 },
        abort() {},
      }),
      finish() {},
    }
    const runner = createCaptureTransitionRunner(transition, { current: effect }, () => {})
    const disconnect = runner.connect()
    const uploader = makeUploader()

    transition.start(hostDiv, () => bump())
    runner.frame(uploader)
    fake.created[0]?.publish()
    flushRafs(rafQueue)
    runner.frame(uploader)
    makeCoverRenderer({}).drive(runner.cover)
    await flushMicrotasks()

    expect(capturedAfterText).toBe('new')
    expect(applied).toEqual([])
    expect(readies).toBe(0)

    // Finish the first transition's capture-after; the layout update runs behind it in FIFO order.
    runner.frame(uploader)
    fake.created[1]?.publish()
    flushRafs(rafQueue)
    runner.frame(uploader)
    expect(readies).toBe(1)

    // Now the layout update that was queued inside flushSync runs on the next transition.
    runner.frame(uploader)
    fake.created[2]?.publish()
    flushRafs(rafQueue)
    runner.frame(uploader)
    makeCoverRenderer({}).drive(runner.cover)
    await flushMicrotasks()
    expect(applied).toEqual(['layout'])

    disconnect()
    act(() => root.unmount())
  })

  it('rejects non-qualifying cover draws before releasing the update on a valid screen draw', async () => {
    const fake = makeFakeEngine()
    setCaptureEngine(fake.engine)
    const transition = createCaptureTransition()
    const applied: string[] = []
    let readies = 0
    const effect: CaptureTransitionEffect<void> = {
      accept: () => ({
        before: snapshot('before'),
        copy() {},
        ready: () => { readies += 1 },
        abort() {},
      }),
      finish() {},
    }
    const runner = createCaptureTransitionRunner(transition, { current: effect }, () => {})
    const disconnect = runner.connect()
    const uploader = makeUploader()

    transition.start(connectedTarget(), () => applied.push('A'))
    runner.frame(uploader)
    fake.created[0]?.publish()
    flushRafs(rafQueue)
    runner.frame(uploader)

    makeCoverRenderer({ offscreen: true }).drive(runner.cover)
    makeCoverRenderer({ colorWrite: false }).drive(runner.cover)
    makeCoverRenderer({ trianglesDelta: 0 }).drive(runner.cover)
    makeCoverRenderer({ overrideMaterial: true }).drive(runner.cover)
    await flushMicrotasks()
    expect(applied).toEqual([])

    makeCoverRenderer({}).drive(runner.cover)
    await flushMicrotasks()
    expect(applied).toEqual(['A'])
    expect(readies).toBe(1)
    disconnect()
  })

  it('waits one extra frame when drawTrailsPaint is true and honors both 1 s timeouts', async () => {
    const fake = makeFakeEngine({ drawTrailsPaint: true })
    setCaptureEngine(fake.engine)
    const transition = createCaptureTransition()
    const applied: string[] = []
    let aborts = 0
    const effect: CaptureTransitionEffect<void> = {
      accept: () => ({
        before: snapshot('before'),
        copy() {},
        ready() {},
        abort: () => { aborts += 1 },
      }),
      finish() {},
    }
    const runner = createCaptureTransitionRunner(transition, { current: effect }, () => {})
    const disconnect = runner.connect()
    const uploader = makeUploader()

    transition.start(connectedTarget(), () => applied.push('A'))
    runner.frame(uploader)
    fake.created[0]?.publish()
    flushRafs(rafQueue)
    runner.frame(uploader)
    // First frame with drawTrailsPaint settles without copying or advancing to present-before.
    makeCoverRenderer({}).drive(runner.cover)
    await flushMicrotasks()
    expect(applied).toEqual([])

    // Exceeding CAPTURE_REQUEST_LIMIT_MS aborts the run and applies A once.
    vi.advanceTimersByTime(CAPTURE_REQUEST_LIMIT_MS)
    await flushMicrotasks()
    expect(applied).toEqual(['A'])
    expect(aborts).toBe(1)

    // Now test QUEUED_REQUEST_LIMIT_MS with accept() returning 'wait'.
    const waitEffect: CaptureTransitionEffect<void> = { accept: () => 'wait', finish() {} }
    disconnect()
    const runner2 = createCaptureTransitionRunner(transition, { current: waitEffect }, () => {})
    const disconnect2 = runner2.connect()
    transition.start(connectedTarget(), () => applied.push('B'))
    runner2.frame(uploader)
    expect(applied).toEqual(['A'])
    vi.advanceTimersByTime(QUEUED_REQUEST_LIMIT_MS)
    expect(applied).toEqual(['A', 'B'])
    disconnect2()
  })
})
