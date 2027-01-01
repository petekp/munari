// @vitest-environment happy-dom
//
// Rasterized capture controlled-await schedule explorer.
//
// Drives the real `createRasterizedSource` + `createCaptureCanvas` loop with a
// controllable clock (including inline callbacks), deferred `motionSettling`
// promises, deferred `rasterize` calls with release accounting, context loss,
// pad/size changes, live toggles, and disposal (decisions.md #21, #62, #66).

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createRasterizedSource,
  type CaptureClock,
  type DomPaintReceipt,
  type DomTextureSource,
  type RasterImage,
} from '@munari/core'
import { installRasterContext, PAST_THE_GAP_MS } from './captureEngineHarnesses'

interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T): void
  reject(reason: Error): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface TimerEntry {
  readonly at: number
  readonly run: () => void
  cancelled: boolean
}

interface FrameEntry {
  readonly run: () => void
  cancelled: boolean
}

interface RasterCall {
  readonly id: number
  readonly deferred: Deferred<RasterImage>
  readonly outsetAtStart: number
  readonly readAtStart: number
  settled: boolean
  image: HTMLCanvasElement | null
}

interface MotionHandle {
  readonly ready: Deferred<void>
  pending: boolean
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

async function drainMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i++) await Promise.resolve()
}

interface HarnessOptions {
  inlineWait?: boolean
  inlineAfterFrame?: boolean
}

function makeControlledSource(options: HarnessOptions = {}) {
  let now = 0
  let inFlight = 0
  let maxInFlight = 0
  let nextRasterId = 1
  let currentOutset = 0
  let disposed = false
  let contextLost = false
  let minValidRead = 0
  let lastGeneration = 0
  let lastPublishedRead = 0
  let inlineCallbackFired = false
  let requiredRead = 0
  const timers: TimerEntry[] = []
  const frames: FrameEntry[] = []
  const rasters: RasterCall[] = []
  const releaseCounts = new Map<RasterImage, number>()
  const published: DomPaintReceipt[] = []
  const motionHandles: MotionHandle[] = []
  const violations: string[] = []
  const errors: Error[] = []
  const rasterByImage = new WeakMap<RasterImage, RasterCall>()
  let lastPublishedOutset: number | null = null
  let activeRaster: RasterCall | null = null

  const clock: CaptureClock = {
    now: () => now,
    wait: (run, ms) => {
      if (options.inlineWait && ms <= 0) {
        inlineCallbackFired = true
        run()
        return () => {}
      }
      const entry: TimerEntry = { at: now + ms, run, cancelled: false }
      timers.push(entry)
      return () => {
        entry.cancelled = true
      }
    },
    afterFrame: (run) => {
      if (options.inlineAfterFrame) {
        inlineCallbackFired = true
        run()
        return () => {}
      }
      const entry: FrameEntry = { run, cancelled: false }
      frames.push(entry)
      return () => {
        entry.cancelled = true
      }
    },
  }

  let source!: DomTextureSource
  const rasterize = Object.assign(
    async (): Promise<RasterImage> => {
      const id = nextRasterId++
      const d = deferred<RasterImage>()
      const call: RasterCall = {
        id,
        deferred: d,
        outsetAtStart: currentOutset,
        readAtStart: source.nextRead() - 1,
        settled: false,
        image: null,
      }
      rasters.push(call)
      activeRaster = call
      inFlight += 1
      if (inFlight > maxInFlight) maxInFlight = inFlight
      try {
        const image = await d.promise
        return image
      } finally {
        inFlight -= 1
        if (activeRaster === call) activeRaster = null
      }
    },
    {
      release: (image: RasterImage) => {
        releaseCounts.set(image, (releaseCounts.get(image) ?? 0) + 1)
      },
    },
  )

  const rootEl = document.createElement('div')
  Object.defineProperty(rootEl, 'getAnimations', {
    configurable: true,
    value: () =>
      motionHandles
        .filter(h => h.pending)
        .map(h => ({
          playState: 'running',
          pending: h.pending,
          ready: h.ready.promise,
          pause() {},
          play() {},
        })),
  })

  source = createRasterizedSource(
    rasterize,
    'test-sched',
    rootEl,
    100,
    50,
    {
      onError: (err) => {
        errors.push(err instanceof Error ? err : new Error(String(err)))
      },
    },
    clock,
  )

  source.subscribePaint((receipt) => {
    published.push(receipt)
    if (disposed) violations.push(`published after dispose: read=${receipt.read}`)
    if (contextLost) violations.push(`published while context lost: read=${receipt.read}`)
    if (receipt.read < minValidRead) {
      violations.push(`published pre-loss read=${receipt.read} < minValidRead=${minValidRead}`)
    }
    if (receipt.frame.generation <= lastGeneration) {
      violations.push(`non-increasing generation=${receipt.frame.generation} <= ${lastGeneration}`)
    }
    if (receipt.read < lastPublishedRead) {
      violations.push(`non-monotonic read=${receipt.read} < ${lastPublishedRead}`)
    }
    if (activeRaster && activeRaster.outsetAtStart !== currentOutset) {
      violations.push(`published stale-pad raster outset=${activeRaster.outsetAtStart} current=${currentOutset}`)
    }
    lastPublishedOutset = currentOutset
    lastGeneration = receipt.frame.generation
    lastPublishedRead = receipt.read
  })

  const makeImage = () => {
    const img = document.createElement('canvas')
    img.width = source.canvas.width
    img.height = source.canvas.height
    return img
  }

  const actions = {
    source,
    get disposed() { return disposed },
    get contextLost() { return contextLost },
    get maxInFlight() { return maxInFlight },
    get inFlight() { return inFlight },
    get inlineCallbackFired() { return inlineCallbackFired },
    get lastPublishedOutset() { return lastPublishedOutset },
    get requiredRead() { return requiredRead },
    get violations() { return violations },
    get errors() { return errors },
    get published() { return published },
    get rasters() { return rasters },
    get pendingTimers() { return timers.filter(t => !t.cancelled).length },
    get pendingFrames() { return frames.filter(f => !f.cancelled).length },
    get pendingMotion() { return motionHandles.some(h => h.pending) },
    get pendingRaster() { return rasters.find(r => !r.settled) ?? null },
    get releaseCounts() { return releaseCounts },

    armMotionPause() {
      const handle: MotionHandle = { ready: deferred<void>(), pending: true }
      motionHandles.push(handle)
      return handle
    },
    resolveMotion() {
      for (const h of motionHandles) {
        if (!h.pending) continue
        h.pending = false
        h.ready.resolve(undefined)
      }
    },
    fireFrames() {
      const batch = frames.splice(0)
      for (const entry of batch) {
        if (!entry.cancelled) entry.run()
      }
    },
    advance(ms: number) {
      now += ms
      const ready = timers.filter(t => !t.cancelled && t.at <= now)
      for (const entry of ready) {
        const idx = timers.indexOf(entry)
        if (idx >= 0) timers.splice(idx, 1)
        if (!entry.cancelled) entry.run()
      }
    },
    resolveNextRaster() {
      const next = rasters.find(r => !r.settled)
      if (!next) return false
      next.settled = true
      const img = makeImage()
      next.image = img
      releaseCounts.set(img, 0)
      rasterByImage.set(img, next)
      next.deferred.resolve(img)
      return true
    },
    rejectNextRaster() {
      const next = rasters.find(r => !r.settled)
      if (!next) return false
      next.settled = true
      next.deferred.reject(new Error(`raster-${next.id} failed`))
      return true
    },
    repaint(immediate = false) {
      if (!disposed && !contextLost) requiredRead = Math.max(requiredRead, source.nextRead())
      source.repaint(immediate ? { immediate: true } : undefined)
    },
    setPad(nextPad: number) {
      const changed = currentOutset !== nextPad
      currentOutset = nextPad
      if (!disposed && !contextLost && changed) requiredRead = Math.max(requiredRead, source.nextRead())
      source.setPad(nextPad)
    },
    setSize(w: number, h: number) {
      if (!disposed && !contextLost) requiredRead = Math.max(requiredRead, source.nextRead())
      source.setSize(w, h)
    },
    setLive(next: boolean) {
      if (!disposed && !contextLost && next) requiredRead = Math.max(requiredRead, source.nextRead())
      source.setLive(next)
    },
    loseContext() {
      contextLost = true
      minValidRead = Infinity
      source.canvas.dispatchEvent(new Event('contextlost'))
    },
    restoreContext() {
      contextLost = false
      minValidRead = source.nextRead()
      requiredRead = minValidRead
      source.canvas.dispatchEvent(new Event('contextrestored'))
    },
    dispose() {
      disposed = true
      source.dispose()
    },
    async settleAll() {
      actions.resolveMotion()
      for (let round = 0; round < 12; round++) {
        await drainMicrotasks(6)
        actions.fireFrames()
        await drainMicrotasks(6)
        if (actions.pendingRaster) {
          actions.resolveNextRaster()
          await drainMicrotasks(6)
          continue
        }
        if (actions.pendingTimers > 0) {
          actions.advance(PAST_THE_GAP_MS)
          await drainMicrotasks(6)
          actions.fireFrames()
          await drainMicrotasks(6)
          continue
        }
        if (actions.pendingFrames === 0 && !actions.pendingRaster) break
      }
      await drainMicrotasks(6)
    },
    assertInvariants() {
      expect(maxInFlight).toBeLessThanOrEqual(1)
      expect(violations).toEqual([])
      for (const [img, count] of releaseCounts) {
        const call = rasterByImage.get(img)
        if (call?.settled) expect(count, `image for raster-${call.id} release count`).toBe(1)
      }
    },
    async assertIdleZero() {
      const before = rasters.length
      actions.advance(PAST_THE_GAP_MS * 2)
      actions.fireFrames()
      await drainMicrotasks(6)
      expect(rasters.length).toBe(before)
    },
  }
  return actions
}

describe('rasterized capture schedule explorer', () => {
  let restoreContext = () => {}

  beforeEach(() => {
    restoreContext = installRasterContext()
  })

  afterEach(() => {
    restoreContext()
    document.body.replaceChildren()
  })

  it('rejects a raster whose pad changed mid-flight and recaptures cleanly with the new pad', async () => {
    const h = makeControlledSource()
    await drainMicrotasks()
    h.fireFrames()
    await drainMicrotasks()
    expect(h.pendingRaster).not.toBeNull()

    h.setPad(4)
    h.resolveNextRaster()
    await drainMicrotasks()
    // The stale-pad raster must never have published.
    expect(h.published).toHaveLength(0)

    await h.settleAll()
    expect(h.source.painted()).toBe(true)
    expect(h.lastPublishedOutset).toBe(4)
    h.assertInvariants()
    await h.assertIdleZero()
    h.dispose()
  })

  it('survives synchronous inline wait/afterFrame callbacks without wedging cancelWait', async () => {
    const h = makeControlledSource({ inlineWait: true, inlineAfterFrame: true })
    await drainMicrotasks()
    expect(h.inlineCallbackFired).toBe(true)
    expect(h.pendingRaster).not.toBeNull()
    h.resolveNextRaster()
    await h.settleAll()
    expect(h.source.painted()).toBe(true)
    h.repaint(true)
    await h.settleAll()
    expect(h.source.currentPaint()!.read).toBeGreaterThanOrEqual(h.requiredRead)
    h.assertInvariants()
    await h.assertIdleZero()
    h.dispose()
  })

  const matrixStates = [
    'waiting-in-afterFrame',
    'waiting-in-pacing-gap',
    'paused-in-motionSettling',
    'paused-in-rasterize',
    'inline-clock-wait',
    'context-lost',
  ] as const
  const matrixInterrupts = [
    'repaint',
    'repaint-immediate',
    'setPad',
    'setSize',
    'loss-restore',
    'loss-immediate-restore',
    'reject',
    'live-toggle',
    'dispose',
  ] as const

  async function driveToState(h: ReturnType<typeof makeControlledSource>, state: (typeof matrixStates)[number]) {
    if (state === 'waiting-in-afterFrame') {
      await drainMicrotasks()
      expect(h.pendingFrames).toBeGreaterThan(0)
    } else if (state === 'waiting-in-pacing-gap') {
      await h.settleAll()
      h.repaint(false)
      await drainMicrotasks()
      h.fireFrames()
      await drainMicrotasks()
    } else if (state === 'paused-in-motionSettling') {
      h.armMotionPause()
      await drainMicrotasks()
      h.fireFrames()
      await drainMicrotasks()
      expect(h.pendingMotion).toBe(true)
    } else if (state === 'paused-in-rasterize' || state === 'inline-clock-wait') {
      await drainMicrotasks()
      h.fireFrames()
      await drainMicrotasks()
      expect(h.pendingRaster).not.toBeNull()
    } else {
      await drainMicrotasks()
      h.loseContext()
    }
  }

  async function applyInterrupt(h: ReturnType<typeof makeControlledSource>, interrupt: (typeof matrixInterrupts)[number]) {
    if (interrupt === 'repaint') h.repaint(false)
    else if (interrupt === 'repaint-immediate') h.repaint(true)
    else if (interrupt === 'setPad') h.setPad(4)
    else if (interrupt === 'setSize') h.setSize(180, 90)
    else if (interrupt === 'loss-restore') {
      h.loseContext()
      h.restoreContext()
    } else if (interrupt === 'loss-immediate-restore') {
      h.loseContext()
      h.repaint(true)
      h.restoreContext()
    } else if (interrupt === 'reject') {
      h.rejectNextRaster()
      await drainMicrotasks()
      h.repaint(false)
    } else if (interrupt === 'live-toggle') {
      h.setLive(true)
      h.setLive(false)
    } else {
      h.dispose()
    }
  }

  it('explores the systematic suspension-point x interruption matrix', async () => {
    let explored = 0
    for (const state of matrixStates) {
      for (const interrupt of matrixInterrupts) {
        const h = makeControlledSource(
          state === 'inline-clock-wait' ? { inlineWait: true, inlineAfterFrame: true } : {},
        )
        await driveToState(h, state)
        await applyInterrupt(h, interrupt)

        if (!h.disposed) {
          if (h.contextLost) h.restoreContext()
          await h.settleAll()
          expect(h.source.painted(), `${state}/${interrupt} painted`).toBe(true)
          expect(h.source.currentPaint()!.read, `${state}/${interrupt} liveness`).toBeGreaterThanOrEqual(h.requiredRead)
          await h.assertIdleZero()
        } else {
          h.resolveMotion()
          while (h.pendingRaster) h.resolveNextRaster()
          await drainMicrotasks(8)
        }
        h.assertInvariants()
        if (!h.disposed) h.dispose()
        explored += 1
      }
    }
    expect(explored).toBe(matrixStates.length * matrixInterrupts.length)
  })

  interface RandomCoverage {
    lossMidRaster: number
    lossMidMotion: number
    padMidRaster: number
    errorsMidRun: number
    disposeMidRaster: number
  }

  function applyRandomStep(
    h: ReturnType<typeof makeControlledSource>,
    rng: () => number,
    step: number,
    cov: RandomCoverage,
  ) {
    const actions: readonly [number, () => void][] = [
      [0.12, () => h.repaint(false)],
      [0.22, () => h.repaint(true)],
      [0.30, () => {
        if (h.pendingRaster) cov.padMidRaster += 1
        h.setPad(rng() < 0.5 ? 0 : 4)
      }],
      [0.37, () => h.setSize(rng() < 0.5 ? 120 : 180, 60)],
      [0.43, () => h.setLive(rng() < 0.5)],
      [0.51, () => {
        if (h.pendingRaster) cov.lossMidRaster += 1
        if (h.pendingMotion) cov.lossMidMotion += 1
        h.loseContext()
      }],
      [0.59, () => { if (h.contextLost) h.restoreContext() }],
      [0.69, () => { h.resolveNextRaster() }],
      [0.77, () => { if (h.rejectNextRaster()) cov.errorsMidRun += 1 }],
      [0.84, () => h.resolveMotion()],
      [0.91, () => h.fireFrames()],
      [0.97, () => h.advance(PAST_THE_GAP_MS)],
      [1.00, () => {
        if (step >= 5 && h.pendingRaster) {
          cov.disposeMidRaster += 1
          h.dispose()
        }
      }],
    ]
    const r = rng()
    for (const [cutoff, run] of actions) {
      if (r < cutoff) {
        run()
        return
      }
    }
  }

  it('explores 200 deterministic seeded multi-step schedules with coverage floors', async () => {
    const rng = mulberry32(0x5eed1234)
    const cov: RandomCoverage = {
      lossMidRaster: 0,
      lossMidMotion: 0,
      padMidRaster: 0,
      errorsMidRun: 0,
      disposeMidRaster: 0,
    }
    let inlineRuns = 0

    for (let seed = 0; seed < 200; seed++) {
      const inline = seed % 10 === 0
      const h = makeControlledSource(inline ? { inlineWait: true, inlineAfterFrame: true } : {})
      if (inline) inlineRuns += 1
      if (seed % 4 === 0) h.armMotionPause()

      for (let step = 0; step < 10 && !h.disposed; step++) {
        applyRandomStep(h, rng, step, cov)
        await drainMicrotasks(4)
        h.assertInvariants()
      }

      if (!h.disposed) {
        if (h.contextLost) h.restoreContext()
        h.setLive(false)
        h.repaint(true)
        await h.settleAll()
        expect(h.source.painted(), `seed ${seed} painted`).toBe(true)
        expect(h.source.currentPaint()!.read, `seed ${seed} liveness`).toBeGreaterThanOrEqual(h.requiredRead)
        await h.assertIdleZero()
        h.assertInvariants()
        h.dispose()
      } else {
        h.resolveMotion()
        while (h.pendingRaster) h.resolveNextRaster()
        await drainMicrotasks(8)
        h.assertInvariants()
      }
    }

    expect(cov.lossMidRaster).toBeGreaterThan(0)
    expect(cov.lossMidMotion).toBeGreaterThan(0)
    expect(cov.padMidRaster).toBeGreaterThan(0)
    expect(cov.errorsMidRun).toBeGreaterThan(0)
    expect(inlineRuns).toBeGreaterThan(0)
    expect(cov.disposeMidRaster).toBeGreaterThan(0)
  })
})
