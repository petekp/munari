// @vitest-environment happy-dom
import { createElement, use, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SurfaceCanvas as GpuSurfaceCanvas } from '../../gpu/SurfaceCanvas'
import { GpuHostContext, getOrCreateGpuHost, type GpuHost } from '../../gpu/host'
import { UNMATCHED_CANVAS_GRACE_MS } from './canvasHostRegistry'
import { createSurfaceHost, mountSurfaceHost, surfaceHost } from './surfaceHostRegistry'

interface CanvasPair {
  readonly hosts: readonly [object, object]
  releaseFirst(): void
  unmount(): void
}

interface Binding {
  mountTwo(id: string): CanvasPair
  pending(id: string): object
  registerPending(id: string): () => void
  mountOne(id: string): { readonly host: object; unmount(): void }
}

const root: Binding = {
  mountTwo(id) {
    const first = mountSurfaceHost(createSurfaceHost(id))
    const second = mountSurfaceHost(createSurfaceHost(id))
    return { hosts: [first.host, second.host], releaseFirst: first.release, unmount: () => { first.release(); second.release() } }
  },
  pending: (id) => surfaceHost(id),
  registerPending: (id) => surfaceHost(id).registerTick(() => {}),
  mountOne(id) {
    const mount = mountSurfaceHost(createSurfaceHost(id))
    return { host: mount.host, unmount: mount.release }
  },
}

function renderGpuCanvases(id: string, count: number) {
  const seen: GpuHost[] = []
  function Capture(): null {
    const host = use(GpuHostContext)
    if (host) seen.push(host)
    return null
  }
  const container = document.createElement('div')
  document.body.append(container)
  const reactRoot = createRoot(container)
  const canvases: ReactNode[] = []
  for (let index = 0; index < count; index += 1) {
    canvases.push(createElement(GpuSurfaceCanvas, { key: index, id }, createElement(Capture)))
  }
  flushSync(() => reactRoot.render(canvases))
  return {
    seen,
    releaseFirst: () => flushSync(() => reactRoot.render(canvases.slice(1))),
    unmount: () => flushSync(() => reactRoot.unmount()),
  }
}

const gpu: Binding = {
  mountTwo(id) {
    const rendered = renderGpuCanvases(id, 2)
    const first = rendered.seen.at(-2)
    const second = rendered.seen.at(-1)
    if (!first || !second) throw new Error('the two /gpu canvases provided no host')
    return { hosts: [first, second], releaseFirst: rendered.releaseFirst, unmount: rendered.unmount }
  },
  pending: (id) => getOrCreateGpuHost(id),
  registerPending: (id) => getOrCreateGpuHost(id).claimWork(),
  mountOne(id) {
    const rendered = renderGpuCanvases(id, 1)
    const host = rendered.seen.at(-1)
    if (!host) throw new Error('the /gpu canvas provided no host')
    return { host, unmount: rendered.unmount }
  },
}

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe.each([['root', root], ['gpu', gpu]] as const)('%s binding canvas hosts', (_name, binding) => {
  it('gives two canvases under one id two hosts and reports the duplicate once', async () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    const fault = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const pair = binding.mountTwo('twin')
    await Promise.resolve()
    expect(pair.hosts[0]).not.toBe(pair.hosts[1])
    const reports = fault.mock.calls.filter((call) => String(call[0]).includes('id="twin"'))
    expect(reports).toHaveLength(1)
    pair.unmount()
  })

  it('hands the name to the canvas still mounted when the first of two unmounts', async () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const pair = binding.mountTwo('heir')
    await Promise.resolve()
    pair.releaseFirst()
    await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve))
    expect(binding.pending('heir')).toBe(pair.hosts[1])
    pair.unmount()
  })

  it('lets the first canvas adopt the host a Surface beside it registered with', () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const release = binding.registerPending('beside')
    const pending = binding.pending('beside')
    const canvas = binding.mountOne('beside')
    expect(canvas.host).toBe(pending)
    canvas.unmount()
    release()
  })

  it('warns once in development when a Surface still waits for a canvas id after the grace period', () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const canvas = binding.mountOne('present')
    const release = binding.registerPending('absent')
    const again = binding.registerPending('absent')
    const reports = () => warn.mock.calls.map((call) => String(call[0])).filter((text) => text.includes('id="absent"'))
    vi.advanceTimersByTime(UNMATCHED_CANVAS_GRACE_MS - 1)
    expect(reports()).toEqual([])
    vi.advanceTimersByTime(1)
    expect(reports()).toHaveLength(1)
    expect(reports()[0]).toContain('id="present"')
    vi.advanceTimersByTime(UNMATCHED_CANVAS_GRACE_MS)
    expect(reports()).toHaveLength(1)
    release()
    again()
    canvas.unmount()
  })

  it('warns when a Surface waits for a canvas id and no canvas is mounted at all', () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const release = binding.registerPending('alone')
    vi.advanceTimersByTime(UNMATCHED_CANVAS_GRACE_MS)
    const reports = warn.mock.calls.map((call) => String(call[0])).filter((text) => text.includes('id="alone"'))
    expect(reports).toHaveLength(1)
    expect(reports[0]).toContain('No <SurfaceCanvas> is mounted')
    release()
  })

  it('stays quiet when a Surface registers before its own canvas mounts, beside another canvas', () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const other = binding.mountOne('other')
    const release = binding.registerPending('later')
    vi.advanceTimersByTime(UNMATCHED_CANVAS_GRACE_MS - 1)
    const canvas = binding.mountOne('later')
    vi.advanceTimersByTime(UNMATCHED_CANVAS_GRACE_MS)
    expect(warn.mock.calls.filter((call) => String(call[0]).includes('id="later"'))).toEqual([])
    canvas.unmount()
    other.unmount()
    release()
  })

  it('warns when a Surface that names no canvas registered before the only canvas, which has an id', () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const release = binding.registerPending('')
    const canvas = binding.mountOne('named')
    vi.advanceTimersByTime(UNMATCHED_CANVAS_GRACE_MS)
    const reports = warn.mock.calls.map((call) => String(call[0])).filter((text) => text.includes('id="named"'))
    expect(reports).toHaveLength(1)
    expect(reports[0]).toContain('with no id')
    canvas.unmount()
    release()
  })

  it('leaves the unmatched canvas warning out of production', () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.stubEnv('NODE_ENV', 'production')
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const canvas = binding.mountOne('shipped')
    const release = binding.registerPending('typo')
    vi.advanceTimersByTime(UNMATCHED_CANVAS_GRACE_MS)
    expect(warn.mock.calls.filter((call) => String(call[0]).includes('id="typo"'))).toEqual([])
    release()
    canvas.unmount()
    vi.unstubAllEnvs()
  })

  it('frees a named host once its canvas unmounts and nothing is registered', async () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const canvas = binding.mountOne('transient')
    expect(binding.pending('transient')).toBe(canvas.host)
    canvas.unmount()
    await Promise.resolve()
    expect(binding.pending('transient')).not.toBe(canvas.host)
  })

  it('frees a named host when the last registration leaves after its canvas unmounted', async () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const release = binding.registerPending('outlived')
    const canvas = binding.mountOne('outlived')
    canvas.unmount()
    await Promise.resolve()
    expect(binding.pending('outlived')).toBe(canvas.host)
    release()
    await Promise.resolve()
    expect(binding.pending('outlived')).not.toBe(canvas.host)
  })
})
