import { afterEach, describe, expect, it, vi } from 'vitest'
import { keepLoading, lazyModule } from './lazyModule'

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('lazyModule', () => {
  it('wakes its callers when a load fails, and reports the failure until a retry loads the module', async () => {
    vi.useFakeTimers({ toFake: ['performance'] })
    vi.spyOn(console, 'error').mockImplementation(() => {})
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
    vi.spyOn(console, 'error').mockImplementation(() => {})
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
    vi.spyOn(console, 'error').mockImplementation(() => {})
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
    vi.spyOn(console, 'error').mockImplementation(() => {})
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
    vi.spyOn(console, 'error').mockImplementation(() => {})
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
})
