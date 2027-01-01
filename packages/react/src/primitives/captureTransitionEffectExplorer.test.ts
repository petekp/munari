// @vitest-environment happy-dom
//
// Bounded callback-boundary explorer for capture transitions.
//
// Exercises re-entrant finish, start, target removal, reduced-motion flip,
// disconnect, cancel, and throwing hooks across every runner callback boundary
// and both 1 s timeout limits (decisions.md #25, #77).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { createCaptureTransition, QUEUED_REQUEST_LIMIT_MS } from './captureTransition'
import {
  CAPTURE_REQUEST_LIMIT_MS,
  createCaptureTransitionRunner,
  type CaptureTransitionEffect,
  type CaptureTransitionRun,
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

type Boundary = 'accept' | 'copy-before' | 'update' | 'after' | 'copy-after' | 'effect-finish'
type Injection = 'none' | 'finish' | 'start-extra' | 'remove-target' | 'reduced-motion' | 'disconnect' | 'cancel' | 'throw'
type AcceptMode = 'wait-then-run' | 'skip' | 'no-after' | 'with-after' | 'after-null'

interface RunStats {
  readonly started: string[]
  readonly applied: string[]
  readonly accepted: Array<{ ready: number; abort: number; updateRanBeforeCover: boolean }>
  readonly covered: boolean
}

describe('bounded callback-boundary explorer', () => {
  let reducedMotion = false
  let rafQueue: FrameRequestCallback[] = []
  let rafId = 1

  beforeEach(() => {
    reducedMotion = false
    rafQueue = []
    rafId = 1
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({
      matches: reducedMotion,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }))
    vi.stubGlobal('reportError', () => {})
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

  async function runScenario(opts: {
    queueCount: 1 | 2
    throwFirst: boolean
    acceptMode: AcceptMode
    boundary: Boundary
    injection: Injection
    timeoutKind: 'none' | 'queue' | 'capture'
  }): Promise<RunStats> {
    const fake = makeFakeEngine()
    setCaptureEngine(fake.engine)
    reducedMotion = false
    const transition = createCaptureTransition()
    const target = connectedTarget()
    const uploader = makeUploader()
    const started: string[] = []
    const applied: string[] = []
    const accepted: Array<{ ready: number; abort: number; updateRanBeforeCover: boolean }> = []
    const recordByUpdate = new Map<string, { ready: number; abort: number; updateRanBeforeCover: boolean }>()
    let coverQualified = false
    let disconnect = () => {}
    let runner!: ReturnType<typeof createCaptureTransitionRunner<void>>
    let waitedOnce = false
    let injected = false

    const enqueue = (label: string, shouldThrow = false) => {
      started.push(label)
      transition.start(target, () => {
        applied.push(label)
        const rec = recordByUpdate.get(label)
        if (rec && !coverQualified) rec.updateRanBeforeCover = true
        if (opts.boundary === 'update') inject()
        if (shouldThrow) throw new Error(`update ${label} threw`)
      })
    }

    const inject = () => {
      if (injected || opts.injection === 'none') return
      injected = true
      if (opts.injection === 'finish') transition.finish()
      else if (opts.injection === 'start-extra') enqueue('X')
      else if (opts.injection === 'remove-target') target.remove()
      else if (opts.injection === 'reduced-motion') reducedMotion = true
      else if (opts.injection === 'disconnect') disconnect()
      else if (opts.injection === 'cancel') runner.cancel()
      else if (opts.injection === 'throw' && opts.boundary === 'effect-finish') throw new Error('finish threw')
    }

    const effect: CaptureTransitionEffect<void> = {
      accept: () => {
        if (opts.boundary === 'accept') inject()
        if (opts.timeoutKind === 'queue') return 'wait'
        if (opts.acceptMode === 'wait-then-run' && !waitedOnce) {
          waitedOnce = true
          return 'wait'
        }
        if (opts.acceptMode === 'skip') return 'skip'
        const record = { ready: 0, abort: 0, updateRanBeforeCover: false }
        accepted.push(record)
        recordByUpdate.set(started[applied.length] ?? 'A', record)
        const run: CaptureTransitionRun = {
          before: snapshot('before'),
          copy: (_frame, side) => {
            if (side === 'before' && opts.boundary === 'copy-before') inject()
            if (side === 'after' && opts.boundary === 'copy-after') inject()
          },
          ready: () => { record.ready += 1 },
          abort: () => { record.abort += 1 },
        }
        if (opts.acceptMode === 'with-after' || opts.acceptMode === 'after-null') {
          return {
            ...run,
            after: () => {
              if (opts.boundary === 'after') inject()
              return opts.acceptMode === 'with-after' ? snapshot('after') : null
            },
          }
        }
        return run
      },
      finish: () => {
        if (opts.boundary === 'effect-finish') inject()
      },
    }

    runner = createCaptureTransitionRunner(transition, { current: effect }, () => {})
    disconnect = runner.connect()

    enqueue('A', opts.throwFirst)
    if (opts.queueCount === 2) enqueue('B', false)

    for (let step = 0; step < 6; step++) {
      runner.frame(uploader)
      if (opts.timeoutKind === 'queue' && step === 1) {
        vi.advanceTimersByTime(QUEUED_REQUEST_LIMIT_MS)
      }
      if (opts.timeoutKind === 'capture' && fake.created.length > 0) {
        vi.advanceTimersByTime(CAPTURE_REQUEST_LIMIT_MS)
      } else {
        for (const source of fake.created) {
          if (!source.isDisposed()) source.publish()
        }
        flushRafs(rafQueue)
        runner.frame(uploader)
        if (step === 1) {
          makeCoverRenderer({ offscreen: true }).drive(runner.cover)
          await flushMicrotasks()
        }
        coverQualified = true
        makeCoverRenderer({}).drive(runner.cover)
        await flushMicrotasks()
      }
    }

    if (opts.boundary === 'effect-finish' && !injected) transition.finish()
    vi.advanceTimersByTime(Math.max(QUEUED_REQUEST_LIMIT_MS, CAPTURE_REQUEST_LIMIT_MS) + 1)
    await flushMicrotasks()
    disconnect()
    return { started, applied, accepted, covered: coverQualified }
  }

  it('preserves exactly-once, FIFO ordering, and single terminal run notifications across callback schedules', async () => {
    const boundaries: Boundary[] = ['accept', 'copy-before', 'update', 'after', 'copy-after', 'effect-finish']
    const injections: Injection[] = ['none', 'finish', 'start-extra', 'remove-target', 'reduced-motion', 'disconnect', 'cancel']
    const modes: AcceptMode[] = ['wait-then-run', 'skip', 'no-after', 'with-after', 'after-null']
    let explored = 0
    const hitBoundaries = new Set<Boundary>()
    const hitTimeouts = new Set<string>()

    for (const boundary of boundaries) {
      const list = boundary === 'effect-finish' ? [...injections, 'throw' as const] : injections
      for (const injection of list) {
        for (const acceptMode of modes) {
          const stats = await runScenario({
            queueCount: explored % 2 === 0 ? 2 : 1,
            throwFirst: explored % 5 === 0,
            acceptMode,
            boundary,
            injection,
            timeoutKind: 'none',
          })
          explored += 1
          hitBoundaries.add(boundary)
          expect(stats.applied, `${boundary}/${injection}/${acceptMode}`).toEqual(stats.started)
          for (const rec of stats.accepted) {
            expect(rec.ready + rec.abort, `${boundary}/${injection}/${acceptMode} terminal count`).toBeLessThanOrEqual(1)
            // Disconnect calls dispose(), which applies the pending update without abort().
            if (injection !== 'disconnect') {
              expect(rec.ready + rec.abort, `${boundary}/${injection}/${acceptMode} settled`).toBe(1)
            }
            if (injection === 'none' && boundary !== 'effect-finish') {
              expect(rec.updateRanBeforeCover, `${boundary}/${injection}/${acceptMode} cover order`).toBe(false)
            }
          }
        }
      }
    }

    for (const timeoutKind of ['queue', 'capture'] as const) {
      const stats = await runScenario({
        queueCount: 2,
        throwFirst: false,
        acceptMode: 'with-after',
        boundary: 'accept',
        injection: 'none',
        timeoutKind,
      })
      explored += 1
      hitTimeouts.add(timeoutKind)
      expect(stats.applied).toEqual(stats.started)
      for (const rec of stats.accepted) expect(rec.ready + rec.abort).toBe(1)
    }

    expect(explored).toBeGreaterThanOrEqual(200)
    expect(hitBoundaries.size).toBe(boundaries.length)
    expect(hitTimeouts.size).toBe(2)
  })
})
