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

it('shares a pose and the first read time across Surfaces, even when consecutive draws have equal clocks', () => {
  const canvasId = 'sample-draw'
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  host.renderer = asGpu<NonNullable<typeof host.renderer>>({})
  internal.setEngine(makeCrossingTestEngine())
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  roots.push(root)
  let now = 40
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  let target = 1
  const readPose = (at: number) => ({ at, target })
  const readLight = (at: number) => at
  const poses: ReturnType<typeof readPose>[] = []
  const lights: number[] = []
  const rail = ({ sample }: SurfaceFrameContext) => {
    poses.push(sample(readPose))
    now += 1
    target += 1
  }
  const lens = ({ sample }: SurfaceFrameContext) => {
    lights.push(sample(readLight))
    poses.push(sample(readPose))
  }
  flushSync(() => {
    root.render(createElement(Fragment, null,
      createElement(Surface, { canvasId, size: [200, 120], onFrame: rail }, createElement('div', null, 'Rail')),
      createElement(Surface, { canvasId, size: [100, 60], onFrame: lens }, createElement('div', null, 'Lens')),
    ))
  })
  try {
    for (let i = 0; i < 2; i++) {
      now = 40
      tickSurfaces({
        dtMs: 0, elapsedMs: 0, nowMs: 30, stepped: true, viewport: host.viewport,
        items: [], surfaceDrawOrder: new Set(), drewColor: new Set(), runsOnFrame: false, showsCamera: false, usesKeyLight: false,
      }, [...internal.surfaces.values()])
    }
    expect(poses[0]).toEqual({ at: 40, target: 1 })
    expect(poses[1]).toBe(poses[0])
    expect(poses[2]).toEqual({ at: 40, target: 2 })
    expect(poses[3]).toBe(poses[2])
    expect(lights).toEqual([40, 40])
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
})

it('shares a failed sample only for that draw, lets other Surfaces draw and drops the failed frame request', async () => {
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
  let moving = false
  let fail = false
  const read = () => {
    if (fail) {
      fail = false
      throw failure
    }
    return moving
  }
  const onFrame = ({ sample }: SurfaceFrameContext) => sample(read)
  flushSync(() => {
    root.render(createElement(Fragment, null,
      createElement(Surface, { canvasId, size: [200, 120], onFrame }, createElement('div', null, 'Rail')),
      createElement(Surface, { canvasId, size: [120, 80], onFrame }, createElement('div', null, 'Lens')),
      createElement(Surface, { canvasId, size: [100, 60] }, createElement('div', null, 'Later')),
    ))
  })
  let elapsed = 0
  const draw = () => {
    elapsed += 16
    const frame: SurfaceFrame = { dtMs: 16, elapsedMs: elapsed, nowMs: elapsed, viewport: host.viewport, items: [], surfaceDrawOrder: new Set(), drewColor: new Set(), runsOnFrame: false, showsCamera: false, usesKeyLight: false }
    tickSurfaces(frame, [...internal.surfaces.values()])
    for (const item of frame.items) item.onPassComplete?.({ colorWritten: item.colorWrite, triangles: 2 })
    return frame.items.map(item => item.size[0])
  }
  try {
    await Promise.resolve()
    do { draw() } while (host.workClaims() && elapsed < 1000)
    expect(host.workClaims()).toBe(0)
    moving = true
    expect(draw()).toEqual([200, 120, 100])
    expect(host.workClaims()).toBeGreaterThan(0)
    moving = false
    fail = true
    const drawn = draw()
    await Promise.resolve()
    expect(drawn).toEqual([100])
    expect(host.workClaims()).toBe(0)
    expect(reported).toEqual([failure, failure])
    expect(draw()).toEqual([200, 120, 100])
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
