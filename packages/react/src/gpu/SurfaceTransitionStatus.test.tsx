// @vitest-environment happy-dom
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import type { SurfaceStatus } from '../primitives/surface/surfaceStatus'
import { getOrCreateGpuHost, hostInternals } from './host'
import { Surface } from './Surface'
import { drawItemsAt, makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'

const roots: Root[] = []
let capture: ReturnType<typeof makeCrossingTestCapture>['capture']

beforeAll(async () => {
  await import('./finishLookup')
})

beforeEach(() => {
  const fixture = makeCrossingTestCapture(vi.fn<(options?: { immediate?: boolean }) => void>())
  capture = fixture.capture
  setCaptureEngine(fixture.engine)
})

afterEach(() => {
  for (const root of roots.splice(0)) flushSync(() => root.unmount())
  setCaptureEngine(null)
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

it.each([true, false])('stops reporting a transition once a driverless lift reaches the scene (exclusive: %s)', async exclusive => {
  const canvasId = `transition-ends-${String(exclusive)}`
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('Missing test canvas')
  // SAFETY: only `renderer` truthiness and `device` identity are needed by mocked engine methods.
  host.renderer = {} as NonNullable<typeof host.renderer>
  internal.setRendererStatus('ready')
  let uploadedRead = -1
  internal.setEngine(makeCrossingTestEngine({
    onUpload(_gen, read) { uploadedRead = read }, uploaded: () => uploadedRead >= 0,
    uploadedGen: () => uploadedRead, uploadedRead: () => uploadedRead,
  }))
  capture.painted = true
  capture.paintCount = 1
  const statuses: SurfaceStatus[] = []
  try {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    flushSync(() => {
      root.render(createElement(Surface, { canvasId, inScene: true, exclusive, size: [200, 120], onStatusChange: status => statuses.push(status) }, createElement('div', null, 'Sheet')))
    })
    const surface = [...internal.surfaces.values()][0]
    if (!surface) throw new Error('Surface never registered')
    for (let frame = 1; frame <= 4; frame++) {
      for (const item of drawItemsAt(surface, host.viewport, frame * 16)) item.onPassComplete?.({ colorWritten: true, triangles: 2 })
      await Promise.resolve()
    }
    expect(statuses.some(status => status.isTransitioning)).toBe(true)
    expect(statuses.at(-1)).toMatchObject({ presentation: 'scene', isTransitioning: false })
  } finally {
    host.renderer = null
    internal.setRendererStatus('canvas-missing')
    internal.setEngine(null)
  }
})

it.each([
  ['an engine', true],
  ['no engine yet', false],
])('reports the presentation that follows an exclusive change while the Surface rests on the page, with %s', async (_label, withEngine) => {
  const canvasId = `exclusive-at-rest-${String(withEngine)}`
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('Missing test canvas')
  if (withEngine) {
    // SAFETY: only `renderer` truthiness and `device` identity are needed by mocked engine methods.
    host.renderer = {} as NonNullable<typeof host.renderer>
    internal.setRendererStatus('ready')
    internal.setEngine(makeCrossingTestEngine({ onUpload() {}, uploaded: () => false, uploadedGen: () => -1, uploadedRead: () => -1 }))
  }
  const statuses: SurfaceStatus[] = []
  const presentations: (string | null)[] = []
  const render = (root: Root, exclusive: boolean) => root.render(createElement(Surface, {
    canvasId, inScene: false, exclusive, size: [200, 120],
    onStatusChange: status => statuses.push(status),
    onPresentationChange: presentation => presentations.push(presentation),
  }, createElement('div', null, 'Sheet')))
  try {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    flushSync(() => render(root, true))
    await Promise.resolve()
    expect(statuses.at(-1)?.presentation).toBe('page')
    flushSync(() => render(root, false))
    await Promise.resolve()
    await Promise.resolve()
    expect(statuses.at(-1)?.presentation).toBe(null)
    expect(presentations.at(-1)).toBe(null)
    flushSync(() => render(root, true))
    await Promise.resolve()
    await Promise.resolve()
    expect(statuses.at(-1)?.presentation).toBe('page')
    expect(presentations.at(-1)).toBe('page')
  } finally {
    host.renderer = null
    internal.setRendererStatus('canvas-missing')
    internal.setEngine(null)
  }
})

it('still updates status when onPresentationChange throws', async () => {
  const canvasId = 'presentation-throw-status-test'
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('missing host internal')
  const boom = new Error('presentation boom')
  const reportError = vi.fn()
  vi.stubGlobal('reportError', reportError)
  const statuses: SurfaceStatus[] = []
  const render = (root: Root, exclusive: boolean) => root.render(createElement(Surface, {
    canvasId, inScene: false, exclusive, size: [200, 120],
    onStatusChange: status => statuses.push(status),
    onPresentationChange: () => { throw boom },
  }, createElement('div', null, 'Sheet')))
  try {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    flushSync(() => render(root, true))
    await Promise.resolve()
    expect(statuses.at(-1)?.presentation).toBe('page')
    flushSync(() => render(root, false))
    await Promise.resolve()
    await Promise.resolve()
    expect(statuses.at(-1)?.presentation).toBe(null)
    expect(reportError).toHaveBeenCalledWith(boom)
  } finally {
    vi.unstubAllGlobals()
  }
})
