import { describe, expect, it, vi } from 'vitest'
import { lazyModule } from './lazyModule'

describe('lazyModule', () => {
  it('reports a failed load until a retry loads the module', async () => {
    const mod = { name: 'pad draw' }
    const load = vi.fn<() => Promise<typeof mod>>()
      .mockRejectedValueOnce(new Error('chunk fetch failed'))
      .mockResolvedValueOnce(mod)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const get = lazyModule(load, 'test')
    const onLoad = vi.fn()

    expect(get(onLoad)).toBeNull()
    await vi.waitFor(() => expect(get.failed()).toBe(true))
    expect(onLoad).not.toHaveBeenCalled()

    expect(get(onLoad)).toBeNull()
    await vi.waitFor(() => expect(onLoad).toHaveBeenCalledTimes(1))
    expect(get.failed()).toBe(false)
    expect(get(onLoad)).toBe(mod)
    expect(load).toHaveBeenCalledTimes(2)
    errors.mockRestore()
  })
})
