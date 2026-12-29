// @vitest-environment happy-dom

import { Fragment, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { getOrCreateGpuHost, hostInternals, type SurfaceFrame } from './host'
import { asGpu } from './gpuTestDoubles'
import { Surface } from './Surface'
import type { SurfaceFrameContext } from './surfaceDom'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'
import { orderDraws } from './webgpuDraws'
import { createFrameTail, drawSurfaceFrame, tickSurfaces } from './gpuEngine'

const roots: Root[] = []

beforeEach(() => {
  setCaptureEngine(makeCrossingTestCapture(vi.fn()).engine)
})

afterEach(() => {
  for (const root of roots.splice(0)) flushSync(() => root.unmount())
  setCaptureEngine(null)
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

it('draws Surfaces in renderOrder and asks for a frame when it changes', () => {
  const canvasId = 'render-order-test'
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  host.renderer = asGpu<NonNullable<typeof host.renderer>>({})
  internal.setEngine(makeCrossingTestEngine())
  const invalidate = vi.spyOn(host, 'invalidate')
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  const render = (laterOrder: number) => flushSync(() => {
    root.render(createElement(Fragment, null,
      createElement(Surface, { key: 'earlier', canvasId, size: [200, 120], renderOrder: 0 }, createElement('div', null, 'Earlier')),
      createElement(Surface, { key: 'later', canvasId, size: [100, 60], renderOrder: laterOrder }, createElement('div', null, 'Later')),
    ))
  })
  const drawnWidths = () => {
    const frame: SurfaceFrame = { dtMs: 16, elapsedMs: 16, nowMs: 16, viewport: host.viewport, items: [], surfaceDrawOrder: new Set(), drewColor: new Set(), runsOnFrame: false, showsCamera: false, usesKeyLight: false }
    tickSurfaces(frame, [...internal.surfaces.values()])
    return orderDraws(frame.items).baseIndices.map((index) => frame.items[index]?.size[0])
  }

  try {
    render(-1)
    expect(drawnWidths()).toEqual([100, 200])
    invalidate.mockClear()
    render(Number.NEGATIVE_INFINITY)
    expect(invalidate).toHaveBeenCalled()
    expect(drawnWidths()).toEqual([200, 100])
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
})

it('draws the later Surfaces when an earlier onFrame throws, and reports the error', async () => {
  const canvasId = 'frame-isolation-test'
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  host.renderer = asGpu<NonNullable<typeof host.renderer>>({})
  internal.setEngine(makeCrossingTestEngine())
  const reported: Error[] = []
  vi.stubGlobal('reportError', (error: Error) => reported.push(error))
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  const failure = new Error('onFrame failure')
  flushSync(() => {
    root.render(createElement(Fragment, null,
      createElement(Surface, { key: 'earlier', canvasId, size: [200, 120], onFrame: () => { throw failure } }, createElement('div', null, 'Earlier')),
      createElement(Surface, { key: 'later', canvasId, size: [100, 60] }, createElement('div', null, 'Later')),
    ))
  })

  try {
    const frame: SurfaceFrame = { dtMs: 16, elapsedMs: 16, nowMs: 16, viewport: host.viewport, items: [], surfaceDrawOrder: new Set(), drewColor: new Set(), runsOnFrame: false, showsCamera: false, usesKeyLight: false }
    tickSurfaces(frame, [...internal.surfaces.values()])
    expect(frame.items.map((item) => item.size[0])).toContain(100)
    await Promise.resolve()
    expect(reported).toEqual([failure])
  } finally {
    host.renderer = null
    internal.setEngine(null)
    vi.unstubAllGlobals()
  }
})

it('counts any onFrame as code that may follow the scroll, and a card off the page plane as one that shows the camera', () => {
  const canvasId = 'frame-viewport-read-test'
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  host.renderer = asGpu<NonNullable<typeof host.renderer>>({})
  internal.setEngine(makeCrossingTestEngine())
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  const shownWith = (onFrame?: (ctx: SurfaceFrameContext) => void) => {
    flushSync(() => {
      root.render(createElement(Surface, { canvasId, size: [200, 120], onFrame }, createElement('div', null, 'Reads')))
    })
    const frame: SurfaceFrame = { dtMs: 16, elapsedMs: 16, nowMs: 16, viewport: host.viewport, items: [], surfaceDrawOrder: new Set(), drewColor: new Set(), runsOnFrame: false, showsCamera: false, usesKeyLight: false }
    tickSurfaces(frame, [...internal.surfaces.values()])
    return { runsOnFrame: frame.runsOnFrame, showsCamera: frame.showsCamera }
  }

  try {
    expect(shownWith()).toEqual({ runsOnFrame: false, showsCamera: false })
    expect(shownWith(() => {})).toEqual({ runsOnFrame: true, showsCamera: false })
    expect(shownWith((ctx) => { ctx.setPose({ ...ctx.basePose, rz: 0.2 }) })).toEqual({ runsOnFrame: true, showsCamera: false })
    expect(shownWith((ctx) => { ctx.setPose({ ...ctx.basePose, z: 40 }) })).toEqual({ runsOnFrame: true, showsCamera: true })
    expect(shownWith((ctx) => { ctx.setPose({ ...ctx.basePose, ry: 0.2 }) })).toEqual({ runsOnFrame: true, showsCamera: true })
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
})

it('submits nothing when an onFrame ends the renderer', () => {
  const canvasId = 'frame-renderer-end-test'
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  let submissions = 0
  const renderer = asGpu<NonNullable<typeof host.renderer>>({ render: () => ++submissions })
  host.renderer = renderer
  internal.setEngine(makeCrossingTestEngine())
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  flushSync(() => {
    root.render(createElement(Surface, { canvasId, size: [200, 120], onFrame: () => { host.renderer = null } }, createElement('div', null, 'Ends')))
  })

  try {
    expect(drawSurfaceFrame(host, renderer, 16, 16, createFrameTail())).toEqual({ place: false, camera: false, partial: false })
    expect(submissions).toBe(0)
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
})
