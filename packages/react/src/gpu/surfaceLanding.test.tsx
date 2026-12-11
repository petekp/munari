// @vitest-environment happy-dom

import { Fragment, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FRAME_STEP_CEILING_MS, setCaptureEngine, type CrossingPhase } from '@munari/core'
import { syncScrollViewport } from './gpuEngine'
import { getOrCreateGpuHost, hostInternals, type GpuHost, type RegisteredSurface, type SurfaceFrame } from './host'
import { asGpu } from './gpuTestDoubles'
import type { GpuDrawItem, GpuMaterial, GpuMaterialFactory } from './webgpu'
import { Surface } from './Surface'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'
import { LANDING_WAIT_MS } from './surfaceLanding'
import { admitDraws, type DrawBindings } from './webgpuDraws'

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

function sizeViewport(host: GpuHost) {
  const hostEl = document.createElement('div')
  hostEl.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600)
  syncScrollViewport({
    hostEl, canvasEl: document.createElement('canvas'), host, renderer: null, overscan: 0, fov: 42,
    scroll: { appliedWindow: null, redrawOnMove: false }, applyStyle: false,
  })
}

interface Shown { readonly phase: CrossingPhase; readonly progress: number }

function mountHost(canvasId: string, textureReady: (made: number) => () => boolean, upperMaterial?: GpuMaterialFactory) {
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  host.renderer = asGpu<NonNullable<typeof host.renderer>>({})
  sizeViewport(host)
  const base = makeCrossingTestEngine()
  let made = 0
  internal.setEngine({
    ...base,
    createGpuSurfaceTexture: (...args: Parameters<typeof base.createGpuSurfaceTexture>) => {
      const texture = base.createGpuSurfaceTexture(...args)
      return { ...texture, uploaded: textureReady(made++) }
    },
  })
  const shown = new Map<string, Shown[]>([['lower', []], ['upper', []]])
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  const surface = (name: 'lower' | 'upper', renderOrder: number) =>
    createElement(Surface, {
      key: name, canvasId, inScene: true, size: [200, 120], renderOrder, materialFactory: name === 'upper' ? upperMaterial : undefined,
      onFrame: ({ phase, progress }) => { shown.get(name)?.push({ phase, progress }) },
    }, createElement('div', null, name))
  const show = (names: readonly ('lower' | 'upper')[]) => {
    flushSync(() => root.render(createElement(Fragment, null, ...names.map((name) => surface(name, name === 'lower' ? 0 : 1)))))
    return [...internal.surfaces.values()]
  }
  return { host, internal, show, shown }
}

function mountPair(canvasId: string, upperReady: () => boolean) {
  const mounted = mountHost(canvasId, (made) => (made === 0 ? () => true : upperReady))
  const [lower, upper] = mounted.show(['lower', 'upper'])
  if (!lower || !upper) throw new Error('Both Surfaces must register')
  return { ...mounted, lower, upper }
}

function submit(
  host: GpuHost, surfaces: readonly [RegisteredSurface, DOMRect][], elapsedMs: number, dtMs = 16, binds: (item: GpuDrawItem) => boolean = () => true,
) {
  const frame: SurfaceFrame = { dtMs, elapsedMs, nowMs: elapsedMs, viewport: host.viewport, items: [], surfaceDrawOrder: new Map(), usesViewport: false, usesKeyLight: false }
  for (const [surface, rect] of surfaces) surface.tick(frame, rect)
  const bindings = asGpu<DrawBindings>({})
  const { withheld } = admitDraws(frame.items, false, (item) => (binds(item) ? bindings : null), elapsedMs)
  const encoded = frame.items.filter((item) => !withheld.has(item) && binds(item))
  for (const item of encoded) item.onPassComplete?.({ colorWritten: item.colorWrite, triangles: 2 })
  return encoded.filter((item) => item.colorWrite).map((item) => item.size[0] === 200 && item.renderOrder)
}

it('holds a Surface on the page while it would cover one still lifting above it, then lands both together at zero progress', () => {
  let upperReady = false
  const { host, internal, lower, upper, shown } = mountPair('landing-pair', () => upperReady)
  const pair: [RegisteredSurface, DOMRect][] = [[lower, new DOMRect(100, 100, 200, 120)], [upper, new DOMRect(200, 160, 200, 120)]]
  try {
    for (let frame = 1; frame <= 6; frame++) {
      expect(submit(host, pair, frame * 16)).toEqual([])
      expect(lower.hears()).toBe(false)
    }
    expect(shown.get('lower')?.at(-1)).toEqual({ phase: 'gl', progress: 0 })
    upperReady = true
    let landed: (number | false | undefined)[] = []
    for (let frame = 7; landed.length === 0 && frame < 12; frame++) landed = submit(host, pair, frame * 16)
    expect(landed).toEqual([0, 1])
    expect(shown.get('lower')?.at(-1)).toEqual({ phase: 'gl', progress: 0 })
    expect(lower.hears()).toBe(true)
    expect(upper.hears()).toBe(true)
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
})

it('lands a Surface at once when the one lifting beside it does not overlap it', () => {
  const { host, internal, lower, upper } = mountPair('landing-apart', () => false)
  const apart: [RegisteredSurface, DOMRect][] = [[lower, new DOMRect(20, 20, 200, 120)], [upper, new DOMRect(500, 400, 200, 120)]]
  try {
    let landed: (number | false | undefined)[] = []
    for (let frame = 1; landed.length === 0 && frame < 6; frame++) landed = submit(host, apart, frame * 16)
    expect(landed).toEqual([0])
    expect(lower.hears()).toBe(true)
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
})

function unreadyMaterial(ready: Promise<void>) {
  return asGpu<GpuMaterial>({
    ready,
    isReady: () => false,
    isPending: () => false,
    usesDynamicFrameOffset: true,
    ensureBindGroup: () => null,
    pipelineFor: () => null,
    writeCustomUniforms() {},
    updateFrameUniforms() {},
    dispose() {},
  })
}

async function mountUnreadyPair(canvasId: string, ready: Promise<void>) {
  const material = unreadyMaterial(ready)
  const mounted = mountHost(canvasId, () => () => true, { create: () => material })
  const [lower, upper] = mounted.show(['lower', 'upper'])
  if (!lower || !upper) throw new Error('Both Surfaces must register')
  await new Promise((resolve) => setTimeout(resolve, 0))
  const pair: [RegisteredSurface, DOMRect][] = [[lower, new DOMRect(100, 100, 200, 120)], [upper, new DOMRect(200, 160, 200, 120)]]
  return { ...mounted, lower, upper, pair }
}

it('lands a Surface at once beside an overlapping lift whose material failed', async () => {
  const { host, internal, lower, upper, pair } = await mountUnreadyPair('landing-failed', Promise.reject(new Error('pipeline rejected')))
  try {
    let landed: (number | false | undefined)[] = []
    for (let frame = 1; landed.length === 0 && frame < 6; frame++) landed = submit(host, pair, frame * 16)
    expect(landed).toEqual([0])
    expect(lower.hears()).toBe(true)
    expect(upper.hears()).toBe(false)
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
})

it('holds a Surface back beside an overlapping lift whose material is still building', async () => {
  const { host, internal, lower, pair } = await mountUnreadyPair('landing-building', new Promise(() => {}))
  try {
    for (let frame = 1; frame <= 10; frame++) expect(submit(host, pair, frame * 16)).toEqual([])
    expect(lower.hears()).toBe(false)
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
})

it('holds a Surface back for an overlapping slow lift until its own wait reaches the bound on the submission clock, without restarting it', () => {
  const { host, internal, show, shown } = mountHost('landing-slow', (made) => () => made > 0)
  const [upper] = show(['upper'])
  if (!upper) throw new Error('The upper Surface must register')
  const upperRect = new DOMRect(200, 160, 200, 120)
  const stepMs = 250
  const ceilingDtMs = FRAME_STEP_CEILING_MS
  try {
    let now = 0
    for (let frame = 0; frame < 70; frame++) submit(host, [[upper, upperRect]], (now += stepMs), ceilingDtMs)
    const lower = show(['upper', 'lower']).find((surface) => surface !== upper)
    if (!lower) throw new Error('The lower Surface must register')
    const pair: [RegisteredSurface, DOMRect][] = [[lower, new DOMRect(100, 100, 200, 120)], [upper, upperRect]]
    let canLandAt: number | null = null
    let landedAt: number | null = null
    const lowerCard = (item: GpuDrawItem) => item.colorWrite && item.size[0] === 200 && item.renderOrder === 0
    for (let frame = 0; landedAt === null && frame < 100; frame++) {
      const atBound = canLandAt !== null && now + stepMs - canLandAt === LANDING_WAIT_MS
      const landed = submit(host, pair, (now += stepMs), ceilingDtMs, (item) => !(atBound && lowerCard(item)))
      if (canLandAt === null && shown.get('lower')?.at(-1)?.phase === 'gl') canLandAt = now
      if (landed.length > 0) landedAt = now
    }
    if (canLandAt === null || landedAt === null) throw new Error('The lower Surface must reach gl and land')
    expect(landedAt - canLandAt).toBe(LANDING_WAIT_MS + stepMs)
    expect(upper.hears()).toBe(false)
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
})
