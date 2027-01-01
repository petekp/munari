// @vitest-environment happy-dom
// Ten-second diagnostics never grant presentation or schedule renderer work.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSurfaceStore } from './surfaceHandle'
import { mountSurfaceHost, resetSurfaceHosts, surfaceHost } from './surfaceHostRegistry'
import { watchSurfaceValidation } from './surfaceValidation'

const IDLE_RUNTIME = { invalidate() {}, placeChanged() {}, setBusy() {}, canvas: null, viewport: () => null }

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('DEV', true)
  class WithDrawElementImage { drawElementImage() {} }
  vi.stubGlobal('CanvasRenderingContext2D', WithDrawElementImage)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); resetSurfaceHosts() })
function waitingSurface() {
  const store = createSurfaceStore('waiting')
  store.acquire(1); store.declarePresentation('page'); store.declarePresentation('canvas'); store.request('canvas')
  return store
}

describe('waiting diagnostics', () => {
  it('warns once while the renderer is unavailable, without onError or work, and cancels the next episode once it is', async () => {
    const store = waitingSurface(), mount = mountSurfaceHost(surfaceHost())
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {}), error = vi.fn()
    store.setCallbacks({ onError: error })
    store.setRendererAvailable(false)
    const stop = watchSurfaceValidation(store, mount.host)
    await vi.advanceTimersByTimeAsync(9999)
    expect(warning).not.toHaveBeenCalled()
    expect(store.hasProtocolWork()).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(warning).toHaveBeenCalledTimes(1)
    expect(warning.mock.calls[0]?.[0]).toContain('an available renderer')
    await vi.advanceTimersByTimeAsync(10000)
    expect(warning).toHaveBeenCalledTimes(1)
    expect(error).not.toHaveBeenCalled()
    expect(store.getState().presented).toBe('page')
    store.request('page'); store.request('canvas')
    await vi.advanceTimersByTimeAsync(9000)
    mount.host.setRuntime(IDLE_RUNTIME)
    store.setRendererAvailable(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(warning).toHaveBeenCalledTimes(1)
    stop(); mount.release()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('does not reset a preparation deadline on unrelated notifications and starts a new evidence episode', async () => {
    const store = waitingSurface(), mount = mountSurfaceHost(surfaceHost())
    mount.host.setRuntime(IDLE_RUNTIME)
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stop = watchSurfaceValidation(store, mount.host)
    await vi.advanceTimersByTimeAsync(9000)
    store.replaceSource('panel')
    await vi.advanceTimersByTimeAsync(1000)
    expect(warning).toHaveBeenCalledTimes(1)
    expect(warning.mock.calls[0]?.[0]).toContain('a scene presenter')
    store.registerPresenter('late')
    await vi.advanceTimersByTimeAsync(10000)
    expect(warning).toHaveBeenCalledTimes(2)
    expect(warning.mock.calls[1]?.[0]).toContain('usable source frame')
    store.prove('late', store.readinessLifetime(), store.epoch())
    vi.runAllTicks()
    expect(vi.getTimerCount()).toBe(0)
    stop(); mount.release()
  })
  it('has no diagnostic timers in production or unsupported fallback', () => {
    const scheduled = vi.spyOn(globalThis, 'setTimeout')
    const mount = mountSurfaceHost(surfaceHost())
    const stop = watchSurfaceValidation(waitingSurface(), mount.host, false)
    vi.runAllTicks()
    expect(scheduled.mock.calls).toEqual([])
    stop()
    vi.stubEnv('DEV', true)
    class WithoutDrawElementImage {}
    vi.stubGlobal('CanvasRenderingContext2D', WithoutDrawElementImage)
    const stopUnsupported = watchSurfaceValidation(waitingSurface(), mount.host)
    vi.runAllTicks()
    expect(vi.getTimerCount()).toBe(0)
    stopUnsupported(); mount.release()
  })
})
