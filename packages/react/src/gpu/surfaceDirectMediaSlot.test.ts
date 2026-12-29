// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { lazyModule, setCaptureEngine, type CaptureEngine } from '@munari/core'
import { directMediaCandidate } from './directMediaCandidate'
import { createGpuHost, hostInternals } from './host'
import { createDirectMediaSlot } from './surfaceDirectMediaSlot'
import type { DirectMediaLoader } from './surfaceDirectMedia'
import { createSurfaceRuntime } from './surfaceRuntime'
import type { SurfaceRenderInputs } from './surfaceRuntimeTypes'

const unavailableEngine: CaptureEngine = {
  name: 'html-in-canvas',
  native: true,
  honorsSurfaceLive: true,
  available: () => false,
  createSource: () => { throw new Error('unreachable') },
  refusal: 'unavailable',
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  setCaptureEngine(null)
  document.body.innerHTML = ''
})

function makeInputs(
  host: ReturnType<typeof createGpuHost>,
  liveRoot: HTMLDivElement,
  captureRoot: HTMLDivElement,
  pageEl: HTMLDivElement,
): SurfaceRenderInputs<never> {
  return {
    host,
    activeInScene: true,
    observesStatus: true,
    props: {
      size: [120, 80],
      explicitSize: [120, 80],
      exclusive: true,
      resolution: 1,
      pointerEvents: 'content',
      pointerRoute: 'auto',
      placement: 'match-dom',
      segments: [1, 1],
      pixelSnap: false,
      drawInScene: true,
      renderOrder: 0,
      effectiveLive: false,
      sleepsFarAway: false,
      finish: undefined,
      finishMod: null,
      finishUnavailable: false,
      bleed: [0, 0],
      shadowMod: null,
      materialProp: undefined,
      chromeEl: liveRoot,
      liveRoot,
      pageEl,
      holdEl: pageEl,
      placeEl: pageEl,
      dockEl: null,
      member: undefined,
      onPresentationChange: undefined,
    },
    captureRoot,
  }
}

function makeMediaRoot(): HTMLDivElement {
  const root = document.createElement('div')
  const img = document.createElement('img')
  img.src = 'a.png'
  root.append(img)
  document.body.append(root)
  return root
}

describe('createDirectMediaSlot lazy load failure and recovery', () => {
  it('clears preparing and page hold on first failure, wakes late mountees, and starts both cards after retry succeeds', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('reportError', vi.fn())
    setCaptureEngine(unavailableEngine)

    const started: string[] = []
    let attempt = 0
    const loader: DirectMediaLoader = {
      resolveRefusal: () => ({ usesDirect: true, refusal: null, directMediaRefused: false }),
      start: (surface) => { started.push(surface.id) },
    }
    const directMediaCode = lazyModule(async () => {
      attempt += 1
      if (attempt === 1) throw new Error('network down')
      return {
        createDirectMediaLoader: () => loader,
        directMediaContentRefusal: () => null,
      }
    }, 'test direct media failed to load')

    const host = createGpuHost('dm-slot-retry-test')
    const internal = hostInternals.get(host)
    if (!internal) throw new Error('missing host internal')
    // SAFETY: `createDirectMediaSlot` and `createSurfaceRuntime.requestPresentation` only read these engine members.
    internal.engine = {
      directMediaCandidate,
      directMediaCode,
      createDirectMediaSlot,
      exclusiveContentRefusal: () => 'capture-unavailable',
    } as never

    const captureRoot1 = document.createElement('div')
    const pageEl1 = document.createElement('div')
    const card1 = createSurfaceRuntime('card-1', makeInputs(host, makeMediaRoot(), captureRoot1, pageEl1))

    // Card 1 triggers attempt 1 and holds the page while loading.
    card1.requestPresentation()
    expect(card1.refusal).toBe('preparing')
    expect(card1.hold.directMediaPending).toBe(true)
    expect([...internal.pageHolds].some((h) => h.holding())).toBe(true)
    expect(attempt).toBe(1)

    // Attempt 1 fails: Card 1 republishes refusal and releases the page hold.
    await vi.advanceTimersByTimeAsync(0)
    expect(directMediaCode.state()).toBe('unavailable')
    expect(card1.refusal).toBe('capture-unavailable')
    expect(card1.hold.directMediaPending).toBe(false)
    expect([...internal.pageHolds].some((h) => h.holding())).toBe(false)

    // Card 2 mounts while state is 'unavailable': reports refusal immediately, holds nobody, and subscribes for retry.
    const captureRoot2 = document.createElement('div')
    const pageEl2 = document.createElement('div')
    const card2 = createSurfaceRuntime('card-2', makeInputs(host, makeMediaRoot(), captureRoot2, pageEl2))
    card2.requestPresentation()
    expect(card2.refusal).toBe('capture-unavailable')
    expect(card2.hold.directMediaPending).toBe(false)
    expect([...internal.pageHolds].some((h) => h.holding())).toBe(false)
    expect(attempt).toBe(1)

    // Retry fires after backoff and succeeds: both cards clear refusal and start.
    await vi.advanceTimersByTimeAsync(1100)
    expect(attempt).toBe(2)
    expect(card1.refusal).toBeNull()
    expect(card2.refusal).toBeNull()
    expect(card1.inScene).toBe(true)
    expect(card2.inScene).toBe(true)
    expect(started).toContain('card-1')
    expect(started).toContain('card-2')

    card1.leaveHost()
    card2.leaveHost()
  })
})
