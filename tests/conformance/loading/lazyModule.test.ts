import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keepLoading, lazyModule } from '@munari/core'

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
let reported: Error[]

beforeEach(() => {
  reported = []
  vi.stubGlobal('reportError', (error: Error) => { reported.push(error) })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('lazyModule', () => {
  it('wakes its callers when a load fails, and reports the failure until a retry loads the module', async () => {
    vi.useFakeTimers({ toFake: ['performance'] })
    const mod = { name: 'pad draw' }
    const load = vi.fn<() => Promise<typeof mod>>()
      .mockRejectedValueOnce(new Error('chunk fetch failed'))
      .mockResolvedValueOnce(mod)
    const get = lazyModule(load, 'test')
    const wake = vi.fn()

    expect(get(wake)).toBeNull()
    await settle()
    expect(get.failed()).toBe(true)
    expect(wake).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1000)
    expect(get(wake)).toBeNull()
    await settle()
    expect(wake).toHaveBeenCalledTimes(2)
    expect(get.failed()).toBe(false)
    expect(get(wake)).toBe(mod)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('runs each wake once per load however often it was passed while loading', async () => {
    let resolve: (mod: { name: string }) => void = () => {}
    const get = lazyModule(() => new Promise<{ name: string }>((done) => { resolve = done }), 'test')
    const wake = vi.fn()
    const other = vi.fn()
    for (let call = 0; call < 50; call++) expect(get(wake)).toBeNull()
    get(other)
    resolve({ name: 'pad draw' })
    await settle()
    expect(wake).toHaveBeenCalledTimes(1)
    expect(other).toHaveBeenCalledTimes(1)
  })

  it('waits longer after each failure before it loads again', async () => {
    vi.useFakeTimers({ toFake: ['performance'] })
    const load = vi.fn<() => Promise<never>>().mockRejectedValue(new Error('offline'))
    const get = lazyModule(load, 'test')
    const wake = vi.fn(() => get(wake))

    get(wake)
    await settle()
    expect(load).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(999)
    get(wake)
    await settle()
    expect(load).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1)
    get(wake)
    await settle()
    expect(load).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1999)
    get(wake)
    await settle()
    expect(load).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1)
    get(wake)
    await settle()
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('loads again for a caller that asked once during the wait, and tells it', async () => {
    vi.useFakeTimers()
    const mod = { name: 'finish' }
    const load = vi.fn<() => Promise<typeof mod>>()
      .mockRejectedValueOnce(new Error('chunk fetch failed'))
      .mockResolvedValueOnce(mod)
    const get = lazyModule(load, 'test')
    get(() => {})
    await vi.advanceTimersByTimeAsync(500)
    const wake = vi.fn()
    expect(get(wake)).toBeNull()
    await vi.advanceTimersByTimeAsync(499)
    expect(load).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(load).toHaveBeenCalledTimes(2)
    expect(wake).toHaveBeenCalledTimes(1)
    expect(get(wake)).toBe(mod)
  })

  it('keeps loading after each failure until the module loads, and stops when told', async () => {
    vi.useFakeTimers()
    const mod = { name: 'finish' }
    const load = vi.fn<() => Promise<typeof mod>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(mod)
    const get = lazyModule(load, 'test')
    keepLoading(get)
    await vi.advanceTimersByTimeAsync(3000)
    expect(get.state()).toBe(mod)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(load).toHaveBeenCalledTimes(3)

    const offline = vi.fn<() => Promise<never>>().mockRejectedValue(new Error('offline'))
    const stop = keepLoading(lazyModule(offline, 'test'))
    stop()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(offline).toHaveBeenCalledTimes(1)
  })

  it('stays unavailable from a failure until a load succeeds', async () => {
    vi.useFakeTimers()
    const mod = { name: 'finish' }
    const load = vi.fn<() => Promise<typeof mod>>()
      .mockRejectedValueOnce(new Error('chunk fetch failed'))
      .mockResolvedValueOnce(mod)
    const get = lazyModule(load, 'test')
    const seen: unknown[] = []
    const unsubscribe = get.subscribe(() => seen.push(get.state()))
    get(() => {})
    await vi.advanceTimersByTimeAsync(0)
    get(() => {})
    await vi.advanceTimersByTimeAsync(1000)
    expect(seen).toEqual(['unavailable', mod])
    unsubscribe()
  })

  it('reports an outage once, across its retries and every module that shares its message', async () => {
    vi.useFakeTimers()
    let isOnline = false
    const offline = new Error('offline')
    const load = () => isOnline ? Promise.resolve({ name: 'glass' }) : Promise.reject(offline)
    const first = lazyModule(load, 'the glass could not load')
    keepLoading(first)
    keepLoading(lazyModule(load, 'the glass could not load'))
    keepLoading(lazyModule(load, 'the shadow could not load'))
    await vi.advanceTimersByTimeAsync(600_000)
    expect(reported.map(({ message }) => message)).toEqual(['munari: the glass could not load', 'munari: the shadow could not load'])
    expect(reported[0]?.cause).toBe(offline)

    isOnline = true
    await vi.advanceTimersByTimeAsync(60_000)
    expect(first.failed()).toBe(false)
    isOnline = false
    keepLoading(lazyModule(load, 'the glass could not load'))
    await vi.advanceTimersByTimeAsync(0)
    expect(reported).toHaveLength(3)
  })

  it('loads at once for a press, with one load at a time', async () => {
    vi.useFakeTimers()
    const mod = { name: 'text' }
    const load = vi.fn<() => Promise<typeof mod>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(mod)
    const get = lazyModule(load, 'test')
    get(() => {})
    await vi.advanceTimersByTimeAsync(0)
    const wake = vi.fn()
    get(wake)
    expect(get.askNow(wake)).toBeNull()
    expect(get.askNow(wake)).toBeNull()
    expect(load).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(get.askNow(wake)).toBe(mod)
    expect(wake).toHaveBeenCalledTimes(1)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('answers a caller that waits as soon as the first load fails, and goes on loading', async () => {
    vi.useFakeTimers()
    const mod = { name: 'engine' }
    const load = vi.fn<() => Promise<typeof mod>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(mod)
    const get = lazyModule(load, 'test')
    expect(await get.settled()).toBeNull()
    expect(await get.settled()).toBeNull()
    await vi.advanceTimersByTimeAsync(1000)
    expect(await get.settled()).toBe(mod)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('hands a module to the caller that kept asking for it, and not to one that stopped', async () => {
    vi.useFakeTimers()
    const mod = { name: 'video' }
    const load = vi.fn<() => Promise<typeof mod>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(mod)
    const get = lazyModule(load, 'test')
    const kept = vi.fn()
    const stopped = vi.fn()
    keepLoading(get, kept)
    const stop = keepLoading(get, stopped)
    await vi.advanceTimersByTimeAsync(0)
    stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(kept.mock.calls).toEqual([[mod]])
    expect(stopped).not.toHaveBeenCalled()
  })
})
