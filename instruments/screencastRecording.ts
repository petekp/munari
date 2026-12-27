// Screencast recording — encoded images and page-frame evidence for one attempt.
// A stopped recording owns every delivered image through the stop response.
// Hosted gaps measured 2026-09-28 reached 35.8 ms while every page frame was
// recorded; acquisition timing cannot replace frame identity (decisions.md #2).
// The recorder owns recording transport and decoding; gates own scene judgments.
import { CDPSession, type Frame, type JSHandle, type Page, type Protocol } from 'puppeteer-core'
import { installScreencastClock, leadingLeftoverCount } from './screencastCoverage.ts'
import { createBrowserDecoder, type BrowserDecoder } from './screencastDecoder.ts'
import { finishCleanup, releaseHandle, type Failure } from './screencastCleanup.ts'
import { validateFrames, type EncodedScreencastFrame, type ScreencastCapture, type ScreencastEncoding } from './screencastCapture.ts'
export { scoreScreencast } from './screencastScoring.ts'
export type { BrowserScorer, CreateScorer, RecordedFrameMetadata, ScoreScreencastOptions, ScoredScreencast, ScoredScreencastRow, ScreencastReference } from './screencastScoring.ts'
export type { EncodedScreencastFrame, ScreencastCapture, ScreencastEncoding } from './screencastCapture.ts'
export type ScreencastOptions = Protocol.Page.StartScreencastRequest & { format: ScreencastEncoding }

// Hosted image timestamps ran 80+ ms ahead of their frames (2026-12-01), so an
// endpoint that must include a page event names that event's frame.
export type StopScreencastOptions =
  | { readonly through: number; readonly timeoutMs: number }
  | { readonly throughPageFrame: number; readonly timeoutMs: number }

// A 25 ms poll ends within two 60 Hz page frames of the endpoint.
const PAGE_FRAME_POLL_MS = 25

export interface ScreencastRecorder {
  start(): Promise<void>
  stop(options: StopScreencastOptions): Promise<ScreencastCapture>
  dispose(): Promise<void>
}

interface EndpointWaiter {
  through: number
  timer: ReturnType<typeof setTimeout>
  settle(timedOut: boolean): void
}

interface RecordingCycle {
  client: CDPSession
  frames: EncodedScreencastFrame[]
  pending: Set<Promise<void>>
  received: number
  acknowledged: number
  failure: Failure | null
  endpoint: EndpointWaiter | null
  onFrame(frame: Protocol.Page.ScreencastFrameEvent): void
  onNavigation(frame: Frame): void
  onClose(): void
}

export interface ScreencastRecorderOptions {
  clockPaint?: 'canvas' | 'dom'
  /** Runs in Node as each image arrives, with its base64 data. */
  onImage?(data: string): void
}

export async function createScreencastRecorder(page: Page, captureOptions: ScreencastOptions, { onImage, clockPaint = 'canvas' }: ScreencastRecorderOptions = {}): Promise<ScreencastRecorder> {
  const recordingOptions = Object.freeze({ ...captureOptions })
  if (recordingOptions.format !== 'png' && recordingOptions.format !== 'jpeg') throw new Error('Screencast encoding must be PNG or JPEG')
  const clock = await page.evaluateHandle(installScreencastClock, clockPaint)
  let state: 'idle' | 'recording' | 'stopping' | 'disposed' = 'idle'
  let cycle: RecordingCycle | null = null
  let startPromise: Promise<void> | null = null
  let stopPromise: Promise<ScreencastCapture> | null = null
  let disposePromise: Promise<void> | null = null
  let disposing = false
  let unusable = false

  const verifyClock = async () => {
    await clock.evaluate(scope => {
      if (window.__screencastClock !== scope) throw new Error('The recording lost its owned page clock')
    })
  }

  const failCycle = (current: RecordingCycle, cause: unknown) => {
    current.failure ??= { cause }
    current.endpoint?.settle(false)
  }

  const releaseCycle = async (current: RecordingCycle): Promise<unknown[]> => {
    const cleanupErrors: unknown[] = []
    current.endpoint?.settle(false)
    while (current.pending.size > 0) await Promise.all([...current.pending])
    try { current.client.off('Page.screencastFrame', current.onFrame) } catch (error) { cleanupErrors.push(error) }
    try { page.off('framenavigated', current.onNavigation) } catch (error) { cleanupErrors.push(error) }
    try { page.off('close', current.onClose) } catch (error) { cleanupErrors.push(error) }
    if (!current.client.detached) {
      try {
        await current.client.detach()
      } catch (error) {
        cleanupErrors.push(error)
      }
    }
    return cleanupErrors
  }

  const begin = async () => {
    let allocated: RecordingCycle | null = null
    try {
      await verifyClock()
      const client = await page.createCDPSession()
      const current: RecordingCycle = {
        client,
        frames: [],
        pending: new Set(),
        received: 0,
        acknowledged: 0,
        failure: null,
        endpoint: null,
        onFrame(frame) {
          current.received++
          const timestamp = frame.metadata.timestamp ?? Number.NaN
          const t = timestamp * 1000
          if (!Number.isFinite(timestamp) || !Number.isFinite(t) || !frame.data.length || frame.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(frame.data)) {
            failCycle(current, new Error('Chrome delivered invalid screencast image metadata'))
          } else {
            current.frames.push(Object.freeze({ index: current.received - 1, t, data: frame.data }))
            if (current.endpoint !== null && t >= current.endpoint.through) current.endpoint.settle(false)
          }
          if (!Number.isInteger(frame.sessionId) || frame.sessionId < 0) {
            failCycle(current, new Error('Chrome delivered an invalid screencast acknowledgement ID'))
            return
          }
          const pending = client.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).then(
            () => { current.acknowledged++ },
            cause => { failCycle(current, cause) },
          )
          current.pending.add(pending)
          void pending.then(() => current.pending.delete(pending))
          try { onImage?.(frame.data) } catch (cause) { failCycle(current, cause) }
        },
        onNavigation(frame) {
          if (frame === page.mainFrame()) failCycle(current, new Error('The page navigated during screencast recording'))
        },
        onClose() { failCycle(current, new Error('The page closed during screencast recording')) },
      }
      allocated = current
      cycle = current
      client.on('Page.screencastFrame', current.onFrame)
      page.on('framenavigated', current.onNavigation)
      page.on('close', current.onClose)
      await client.send('Page.startScreencast', recordingOptions)
      if (current.failure !== null) throw current.failure.cause
    } catch (cause) {
      const cleanupErrors: unknown[] = []
      if (allocated !== null) {
        // A rejected start response does not prove Chrome never began recording.
        if (!allocated.client.detached) {
          try { await allocated.client.send('Page.stopScreencast') } catch (error) { cleanupErrors.push(error) }
        }
        cleanupErrors.push(...await releaseCycle(allocated))
      }
      cycle = null
      state = 'idle'
      unusable = cleanupErrors.length > 0
      finishCleanup({ cause }, cleanupErrors)
    }
  }

  const waitThrough = (current: RecordingCycle, options: { through: number; timeoutMs: number }): Promise<boolean> => {
    if (current.failure !== null || current.frames.some(frame => frame.t >= options.through)) return Promise.resolve(false)
    return new Promise(resolve => {
      const timer = setTimeout(() => current.endpoint?.settle(true), options.timeoutMs)
      const waiter: EndpointWaiter = {
        through: options.through,
        timer,
        settle(timedOut) {
          if (current.endpoint !== waiter) return
          clearTimeout(timer)
          current.endpoint = null
          resolve(timedOut)
        },
      }
      current.endpoint = waiter
    })
  }

  // A recording starts at its first image that shows its own clock. Chrome can
  // deliver images composited before the start call, which show the page without
  // this recording's clock (7-47 ms after start returned, 12 of 16 hosted liftoff
  // recordings, 2026-12-01), so no gate may judge or take a reference from one.
  // A recording that never shows its clock keeps every image and fails in its gate.
  const pageFrameOf = (decoder: JSHandle<BrowserDecoder>, data: string): Promise<number | null> =>
    decoder.evaluate(async (worker, image, encoding) => worker.pageFrame(await worker.decode(image, encoding)), data, recordingOptions.format)

  const countLeftovers = async (frames: readonly EncodedScreencastFrame[]): Promise<number> => {
    const decoder = await page.evaluateHandle(createBrowserDecoder)
    let failure: Failure | null = null
    let count = 0
    try {
      const shown: (number | null)[] = []
      for (const frame of frames) {
        shown.push(await pageFrameOf(decoder, frame.data))
        if (shown.at(-1) !== null) break
      }
      count = leadingLeftoverCount(shown)
    } catch (cause) {
      failure = { cause }
    }
    const cleanupErrors: unknown[] = []
    try { await releaseHandle(decoder) } catch (error) { cleanupErrors.push(error) }
    finishCleanup(failure, cleanupErrors)
    return count
  }

  const waitThroughPageFrame = async (
    current: RecordingCycle,
    options: { throughPageFrame: number; timeoutMs: number },
  ): Promise<{ reached: boolean; timedOut: boolean }> => {
    const deadline = Date.now() + options.timeoutMs
    let decoder: JSHandle<BrowserDecoder> | null = null
    try {
      decoder = await page.evaluateHandle(createBrowserDecoder)
      let checked: EncodedScreencastFrame | undefined
      for (;;) {
        if (current.failure !== null) return { reached: false, timedOut: false }
        const newest = current.frames.at(-1)
        if (newest !== undefined && newest !== checked) {
          checked = newest
          const shown = await pageFrameOf(decoder, newest.data)
          if (shown !== null && shown >= options.throughPageFrame) return { reached: true, timedOut: false }
        }
        if (Date.now() >= deadline) return { reached: false, timedOut: true }
        await new Promise(resolve => setTimeout(resolve, PAGE_FRAME_POLL_MS))
      }
    } catch (cause) {
      failCycle(current, cause)
      return { reached: false, timedOut: false }
    } finally {
      if (decoder !== null) {
        try { await releaseHandle(decoder) } catch (cause) { failCycle(current, cause) }
      }
    }
  }

  const end = async (current: RecordingCycle, options: StopScreencastOptions): Promise<ScreencastCapture> => {
    const outcome = 'throughPageFrame' in options
      ? { endpoint: 'pageFrame' as const, requested: options.throughPageFrame, ...await waitThroughPageFrame(current, options) }
      : { endpoint: 'time' as const, requested: options.through, reached: null, timedOut: await waitThrough(current, options) }
    let failure = current.failure
    const cleanupErrors: unknown[] = []
    try {
      await current.client.send('Page.stopScreencast')
    } catch (cause) {
      if (failure === null) failure = { cause }
      else cleanupErrors.push(cause)
    }
    if (failure === null) {
      try { await verifyClock() } catch (cause) { failure = { cause } }
    }
    cleanupErrors.push(...await releaseCycle(current))
    failure ??= current.failure
    const received = [...current.frames].sort((left, right) => left.t - right.t)
    let leftovers = 0
    if (failure === null) {
      try { leftovers = await countLeftovers(received) } catch (cause) { failure = { cause } }
    }
    cycle = null
    state = 'idle'
    unusable = failure !== null || cleanupErrors.length > 0
    finishCleanup(failure, cleanupErrors)
    const frames = Object.freeze(received.slice(leftovers))
    try { validateFrames(frames) } catch (cause) { unusable = true; throw cause }
    return Object.freeze({
      encoding: recordingOptions.format,
      frames,
      collectionEnd: Object.freeze({
        endpoint: outcome.endpoint,
        requested: outcome.requested,
        reached: outcome.reached ?? frames.some(frame => frame.t >= outcome.requested),
        timedOut: outcome.timedOut,
      }),
      diagnostics: Object.freeze({
        received: current.received,
        acknowledged: current.acknowledged,
        pendingAcknowledgements: current.pending.size,
        sessionId: current.client.id(),
        leftoverImages: leftovers,
      }),
    })
  }

  const dispose = async () => {
    disposing = true
    const cleanupErrors: unknown[] = []
    if (startPromise !== null) {
      try { await startPromise } catch { /* The start caller owns its initiating failure. */ }
    }
    if (state === 'stopping' && stopPromise !== null) {
      try { await stopPromise } catch (error) { cleanupErrors.push(error) }
    } else if (cycle !== null) {
      const current = cycle
      const failureBeforeStop = current.failure
      if (failureBeforeStop !== null) cleanupErrors.push(failureBeforeStop.cause)
      try { await current.client.send('Page.stopScreencast') } catch (error) { cleanupErrors.push(error) }
      cleanupErrors.push(...await releaseCycle(current))
      // An acknowledgement can reject while the stopped stream is being drained.
      if (current.failure !== null && current.failure !== failureBeforeStop) cleanupErrors.push(current.failure.cause)
      cycle = null
    }
    try { await clock.evaluate(scope => scope.dispose()) } catch (error) { cleanupErrors.push(error) }
    try { await releaseHandle(clock) } catch (error) { cleanupErrors.push(error) }
    state = 'disposed'
    finishCleanup(null, cleanupErrors)
  }

  return {
    async start() {
      if (disposing || state !== 'idle' || unusable) throw new Error(`Cannot start a ${unusable ? 'failed' : state} screencast recorder`)
      state = 'recording'
      startPromise = begin()
      try { await startPromise } finally { startPromise = null }
    },
    async stop(options) {
      if (disposing || state !== 'recording' || cycle === null || startPromise !== null || unusable) {
        throw new Error(`Cannot stop a ${unusable ? 'failed' : state} screencast recorder`)
      }
      const valid = 'throughPageFrame' in options ? Number.isInteger(options.throughPageFrame) : Number.isFinite(options.through)
      if (!valid || !Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
        throw new Error('Invalid screencast collection endpoint or timeout')
      }
      state = 'stopping'
      stopPromise = end(cycle, options)
      try { return await stopPromise } finally { stopPromise = null }
    },
    dispose() {
      disposePromise ??= dispose()
      return disposePromise
    },
  }
}
