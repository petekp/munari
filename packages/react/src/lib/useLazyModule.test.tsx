// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { lazyModule } from '@munari/core'
import { useLazyModule } from './useLazyModule'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('gives a mounted component the module once a retry loads it', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('reportError', vi.fn())
  const load = vi.fn<() => Promise<{ name: string }>>()
    .mockRejectedValueOnce(new Error('chunk fetch failed'))
    .mockResolvedValueOnce({ name: 'finish' })
  const code = lazyModule(load, 'test')
  function Card() {
    const mod = useLazyModule(code)
    return <p>{mod === null ? 'loading' : mod === 'unavailable' ? 'plain' : mod.name}</p>
  }
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(<Card />))
  expect(host.textContent).toBe('plain')
  await act(async () => vi.advanceTimersByTimeAsync(1000))
  expect(host.textContent).toBe('finish')
  await act(async () => root.unmount())
})
