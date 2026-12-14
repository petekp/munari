// @vitest-environment happy-dom

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRestClock, type RestClock } from '../primitives/restClock'
import { GpuHostContext, createGpuHost } from './host'
import { useRestClock } from './useRestClock'

function Follower({ clock }: { clock: RestClock }) {
  useRestClock(clock)
  return null
}

describe('/gpu useRestClock', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => Object.assign(new EventTarget(), {
      matches: false, media: query, onchange: null, addListener() {}, removeListener() {},
    }))
  })
  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('keeps the enclosing /gpu canvas drawing until the clock rests', () => {
    const host = createGpuHost('rest-clock')
    const clock = createRestClock({ restAfter: 1000, fadeOut: 500 })
    const root = createRoot(document.body.appendChild(document.createElement('div')))
    flushSync(() => root.render(createElement(GpuHostContext, { value: host }, createElement(Follower, { clock }))))
    expect(host.workClaims()).toBe(1)
    vi.advanceTimersByTime(1600)
    expect(host.workClaims()).toBe(0)
    flushSync(() => root.unmount())
  })

  it('refuses a call outside a /gpu canvas', () => {
    const clock = createRestClock()
    const errors: unknown[] = []
    const root = createRoot(document.body.appendChild(document.createElement('div')), { onUncaughtError: (error) => errors.push(error) })
    flushSync(() => root.render(createElement(Follower, { clock })))
    expect(String(errors[0])).toMatch(/inside one/)
  })
})
