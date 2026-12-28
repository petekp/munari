// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { RenderTarget } from 'three'
import {
  createSurfaceHost,
  mountSurfaceHost,
  resetSurfaceHosts,
  resolveSurfaceHost,
  surfaceHost,
  type SurfaceHostRuntime,
} from './surfaceHostRegistry'

interface RecordingRuntime extends SurfaceHostRuntime {
  readonly busy: boolean[]
  frames: number
}

const runtime = (): RecordingRuntime => {
  const record: RecordingRuntime = {
    busy: [],
    frames: 0,
    invalidate: () => {
      record.frames += 1
    },
    placeChanged: () => {
      record.frames += 1
    },
    setBusy: (busy) => {
      record.busy.push(busy)
    },
    canvas: null, viewport: () => null,
  }
  return record
}

beforeEach(resetSurfaceHosts)

describe('host identity', () => {
  it('returns one host per id, and a distinct default', () => {
    expect(surfaceHost('a')).toBe(surfaceHost('a'))
    expect(surfaceHost('a')).not.toBe(surfaceHost('b'))
    expect(surfaceHost()).toBe(surfaceHost())
    expect(surfaceHost()).not.toBe(surfaceHost('a'))
  })

  it('resolves the default host before any Canvas mounts', () => {
    // A page tree that commits before the Canvas below it is ordinary
    // React, not a mistake — registration is allowed to precede the host.
    expect(resolveSurfaceHost()).toBe(surfaceHost())
  })

  it('resolves the single mounted host when the caller named none', () => {
    const only = surfaceHost('scene')
    mountSurfaceHost(only)
    expect(resolveSurfaceHost()).toBe(only)
  })

  it('refuses to guess between several mounted hosts', () => {
    // Null is the ambiguity fault. Picking one silently produces a Surface
    // that renders in the wrong canvas with nothing anywhere saying so.
    mountSurfaceHost(surfaceHost('left'))
    mountSurfaceHost(surfaceHost('right'))
    expect(resolveSurfaceHost()).toBeNull()
    expect(resolveSurfaceHost('right')).toBe(surfaceHost('right'))
  })

  it('forgets a host runtime when its Canvas unmounts', () => {
    const host = surfaceHost('gone')
    const unmount = mountSurfaceHost(host)
    host.runtime = runtime()
    unmount.release()
    expect(host.runtime).toBeNull()
    expect(resolveSurfaceHost()).toBe(surfaceHost())
    // A registration that outlives its Canvas is harmless, not a throw.
    expect(() => host.invalidate()).not.toThrow()
  })

  it('announces renderer bootstrap once the mounted host has a runtime', () => {
    const host = surfaceHost('boot')
    const mount = mountSurfaceHost(host)
    const seen: Array<SurfaceHostRuntime | null> = []
    const release = host.subscribeRuntime(() => seen.push(host.runtime))
    const live = runtime()
    host.setRuntime(live)
    expect(host.mounted()).toBe(true)
    expect(seen).toEqual([live])
    release()
    mount.release()
  })
})

describe('registration', () => {
  it('hands back a stable empty snapshot', () => {
    // `useSyncExternalStore` compares by reference; a fresh [] per read is
    // an infinite render loop, not a slow one.
    const host = surfaceHost()
    expect(host.sources()).toBe(host.sources())
    expect(host.presenters()).toBe(host.presenters())
  })

  it('replaces by key without the old release deleting the new entry', () => {
    const host = surfaceHost()
    const container = document.createElement('div')
    const release = host.registerSource({ key: 'k', container, content: 'first' })
    host.registerSource({ key: 'k', container, content: 'second' })
    release()
    expect(host.sources()).toHaveLength(1)
    expect(host.sources()[0]?.content).toBe('second')
  })

  it('notifies subscribers on both directions', () => {
    const host = surfaceHost()
    const sources: string[][] = [], presenters: string[][] = []
    const stopSources = host.subscribeSources(() => sources.push(host.sources().map(entry => entry.key)))
    const stopPresenters = host.subscribePresenters(() => presenters.push(host.presenters().map(entry => entry.key)))
    const leaveSource = host.registerSource({ key: 's', container: document.createElement('div'), content: null })
    expect(sources).toEqual([['s']])
    expect(presenters).toEqual([])
    const leavePresenter = host.registerPresenter({ key: 'p', element: createElement('mesh') })
    expect(presenters).toEqual([['p']])
    leaveSource()
    expect(sources).toEqual([['s'], []])
    expect(presenters).toEqual([['p']])
    leavePresenter()
    expect(presenters).toEqual([['p'], []])
    stopSources(); stopPresenters()
  })

  it('snapshots ticks so one unregistering itself cannot skip the next', () => {
    const host = surfaceHost()
    const seen: string[] = []
    let releaseA = () => {}
    releaseA = host.registerTick(() => {
      seen.push('a')
      releaseA()
    })
    host.registerTick(() => seen.push('b'))
    for (const tick of host.ticks()) tick(16)
    expect(seen).toEqual(['a', 'b'])
  })
})

describe('work claims', () => {
  it('promotes on the first claim and restores on the last release', () => {
    const host = surfaceHost()
    const r = runtime()
    host.runtime = r
    const a = host.claimWork()
    const b = host.claimWork()
    expect(r.busy).toEqual([true])
    a()
    a()
    // One Surface settling must not strand another's frames — this is the
    // fault the boolean flag produced on 2026-08-16.
    expect(r.busy).toEqual([true])
    expect(host.workClaims()).toBe(1)
    b()
    b()
    expect(r.busy).toEqual([true, false])
    expect(host.workClaims()).toBe(0)
  })

  it('draws one more frame after the last release', () => {
    // Scene removal is not presentation removal until the renderer draws
    // the scene without the object.
    const host = surfaceHost()
    const r = runtime()
    host.runtime = r
    const release = host.claimWork()
    const beforeRelease = r.frames
    release()
    expect(r.frames).toBe(beforeRelease + 1)
  })
})

describe('the frame tail', () => {
  it('retires only the evidence belonging to a color-cleared target', () => {
    const host = surfaceHost()
    const cleared = new RenderTarget(4, 4)
    const retained = new RenderTarget(4, 4)
    const proven: number[] = []
    host.deferPresentation(cleared, () => proven.push(1))
    host.deferPresentation(retained, () => proven.push(2))
    host.discardTargetPresentations(cleared)
    host.closeFrameTail([cleared, retained])
    expect(proven).toEqual([2])
  })
  it('closes multiple associated targets in one output draw', () => {
    const host = surfaceHost()
    const first = new RenderTarget(4, 4)
    const second = new RenderTarget(4, 4)
    const unrelated = new RenderTarget(4, 4)
    const proven: number[] = []
    host.deferPresentation(first, () => proven.push(1))
    host.deferPresentation(second, () => proven.push(2))
    host.deferPresentation(unrelated, () => proven.push(3))
    host.closeFrameTail([first, second])
    expect(proven).toEqual([1, 2])
    expect(host.deferredPresentations()).toBe(1)
  })
  it('closes only the targets included by a qualified output draw', () => {
    const host = surfaceHost()
    const first = new RenderTarget(4, 4)
    const second = new RenderTarget(4, 4)
    const proven: string[] = []
    host.deferPresentation(first, () => proven.push('a'))
    host.deferPresentation(second, () => proven.push('b'))
    expect(host.deferredPresentations()).toBe(2)
    host.closeFrameTail([first])
    expect(proven).toEqual(['a'])
    expect(host.deferredPresentations()).toBe(1)
    host.closeFrameTail([first])
    expect(proven).toEqual(['a'])
    host.closeFrameTail([second])
    expect(proven).toEqual(['a', 'b'])
    expect(host.deferredPresentations()).toBe(0)
    host.closeFrameTail([first, second])
    expect(proven).toEqual(['a', 'b'])
  })

  it('leaves unrelated targets pending', () => {
    const host = surfaceHost()
    const source = new RenderTarget(4, 4)
    const unrelated = new RenderTarget(4, 4)
    const proven: string[] = []
    host.deferPresentation(source, () => proven.push('a'))
    host.closeFrameTail([unrelated])
    expect(proven).toEqual([])
    expect(host.deferredPresentations()).toBe(1)
    host.closeFrameTail([source])
    expect(proven).toEqual(['a'])
    expect(host.deferredPresentations()).toBe(0)
  })

  it('discards a frame that ended without qualifying output', () => {
    const host = surfaceHost()
    const source = new RenderTarget(4, 4)
    const proven: string[] = []
    host.deferPresentation(source, () => proven.push('a'))
    host.discardFrameTail()
    host.closeFrameTail([source])
    expect(proven).toEqual([])
    expect(host.deferredPresentations()).toBe(0)
  })

  it('keeps newly deferred draws outside the current output transaction', () => {
    const host = surfaceHost()
    const source = new RenderTarget(4, 4)
    const order: number[] = []
    let round = 0
    const again = () => {
      order.push(++round)
      if (round < 2) host.deferPresentation(source, again)
    }
    host.deferPresentation(source, again)
    host.closeFrameTail([source])
    expect(order).toEqual([1])
    host.closeFrameTail([source])
    expect(order).toEqual([1, 2])
  })
})

describe('mount bookkeeping', () => {
  it('a Strict Mode remount is one host, not a duplicate id', async () => {
    // React 18 Strict Mode mounts, then unmounts, then mounts again — and
    // the second registration runs BEFORE the first cleanup. A boolean
    // membership would drop a Canvas that is still on screen.
    const fault = vi.spyOn(console, 'error').mockImplementation(() => {})
    const host = surfaceHost('scene')
    const first = mountSurfaceHost(host)
    const second = mountSurfaceHost(host)
    first.release()
    await Promise.resolve()
    expect(fault).not.toHaveBeenCalled()
    expect(resolveSurfaceHost()).toBe(host)
    second.release()
    expect(resolveSurfaceHost()).toBe(surfaceHost())
    fault.mockRestore()
  })

  it('faults when two Canvases claim one id, and keeps both alive', async () => {
    // The id names exactly one Canvas. Two of them is a scene mistake, and
    // the cost of guessing is a Surface presenting into the wrong canvas —
    // so it is said out loud, and neither host loses its runtime.
    const fault = vi.spyOn(console, 'error').mockImplementation(() => {})
    const firstHost = createSurfaceHost('scene')
    const secondHost = createSurfaceHost('scene')
    const first = mountSurfaceHost(firstHost)
    const second = mountSurfaceHost(secondHost)
    await Promise.resolve()
    expect(fault).toHaveBeenCalledOnce()
    expect(String(fault.mock.calls[0]?.[0])).toContain('id="scene"')
    expect(String(fault.mock.calls[0]?.[0])).toContain('Each Canvas keeps its own renderer')
    first.host.runtime = runtime()
    second.host.runtime = runtime()
    expect(first.host).not.toBe(second.host)
    expect(resolveSurfaceHost('scene')).toBeNull()
    first.release()
    expect(second.host.runtime).not.toBeNull()
    expect(resolveSurfaceHost('scene')).toBe(second.host)
    second.release()
    expect(second.host.runtime).toBeNull()
    fault.mockRestore()
  })

  it('a release called twice does not uncount a live mount', () => {
    const host = surfaceHost('scene')
    const first = mountSurfaceHost(host)
    mountSurfaceHost(host)
    first.release()
    first.release()
    expect(resolveSurfaceHost()).toBe(host)
  })

  it('evicts an idle named host after unmount, while preserving one with pending registrations', async () => {
    const transient = surfaceHost('card-42')
    const firstMount = mountSurfaceHost(transient)
    firstMount.release()
    await Promise.resolve()

    const remounted = createSurfaceHost('card-42')
    const secondMount = mountSurfaceHost(remounted)
    expect(secondMount.host).toBe(remounted)
    expect(secondMount.host).not.toBe(transient)
    secondMount.release()
    await Promise.resolve()

    // While a page-side Surface still holds a registration, the pending host
    // stays resident so a remounting Canvas adopts it; once both release, it retires.
    const held = surfaceHost('card-99')
    const leavePresenter = held.registerPresenter({ key: 'p', element: createElement('mesh') })
    const heldMount = mountSurfaceHost(createSurfaceHost('card-99'))
    expect(heldMount.host).toBe(held)
    heldMount.release()
    await Promise.resolve()

    const adoptedAgain = mountSurfaceHost(createSurfaceHost('card-99'))
    expect(adoptedAgain.host).toBe(held)
    adoptedAgain.release()
    leavePresenter()
    await Promise.resolve()

    const freshAfterDrain = createSurfaceHost('card-99')
    const finalMount = mountSurfaceHost(freshAfterDrain)
    expect(finalMount.host).toBe(freshAfterDrain)
    finalMount.release()
  })

  it('keeps a memoized named page host connected across Strict Mode replay and Activity wake-up', async () => {
    const pageHost = resolveSurfaceHost('card-77')
    expect(pageHost).not.toBeNull()
    if (!pageHost) return

    // Strict Mode replays layout effects (cleanup -> re-subscribe) before
    // passive Canvas mount effects run.
    const stopFirst = pageHost.subscribeRuntime(() => {})
    stopFirst()
    const stopReplayed = pageHost.subscribeRuntime(() => {})
    const firstCanvas = mountSurfaceHost(createSurfaceHost('card-77'))
    expect(firstCanvas.host).toBe(pageHost)

    // Activity mode="hidden" tears down all layout and passive effects and drains microtasks.
    stopReplayed()
    firstCanvas.release()
    await Promise.resolve()

    // Activity mode="visible" re-runs layout effects on the memoized `pageHost`
    // before the passive Canvas mount effect runs with a fresh candidate.
    const stopWoken = pageHost.subscribeRuntime(() => {})
    const wokenCanvas = mountSurfaceHost(createSurfaceHost('card-77'))
    expect(wokenCanvas.host).toBe(pageHost)

    stopWoken()
    wokenCanvas.release()
  })
})

describe('ownership', () => {
  it('reports the duplicate once, not once per commit', async () => {
    const fault = vi.spyOn(console, 'error').mockImplementation(() => {})
    mountSurfaceHost(createSurfaceHost('scene'))
    mountSurfaceHost(createSurfaceHost('scene'))
    mountSurfaceHost(createSurfaceHost('scene'))
    await Promise.resolve()
    expect(fault).toHaveBeenCalledOnce()
    fault.mockRestore()
  })
})
