// @vitest-environment happy-dom

import { Fragment, createElement, type ComponentProps } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FRAME_STEP_CEILING_MS, LANDING_WAIT_MS, setCaptureEngine, type CrossingPhase } from '@munari/core'
import { syncScrollViewport, tickSurfaces } from './gpuEngine'
import { getOrCreateGpuHost, hostInternals, type GpuHost, type RegisteredSurface, type SurfaceFrame } from './host'
import { asGpu } from './gpuTestDoubles'
import type { GpuDrawItem, GpuMaterial, GpuMaterialFactory } from './webgpu'
import { Surface } from './Surface'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'
import { recordPageHolds } from './surfaceLanding'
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

function sizeViewport(host: GpuHost, page = new DOMRect(0, 0, 800, 600), overscan = 0) {
  const hostEl = document.createElement('div')
  hostEl.getBoundingClientRect = () => page
  syncScrollViewport({
    hostEl, canvasEl: document.createElement('canvas'), host, renderer: null, overscan, fov: 42,
    scroll: { appliedWindow: null, redrawOnMove: false }, applyStyle: false,
  })
}

interface Shown { readonly phase: CrossingPhase; readonly progress: number }
type FrameContext = Parameters<NonNullable<ComponentProps<typeof Surface>['onFrame']>>[0]

function mountHost(
  canvasId: string, textureReady: (made: number) => () => boolean, upperMaterial?: GpuMaterialFactory, upperFrame?: (frame: FrameContext) => void,
) {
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
  const surface = (name: 'lower' | 'upper', renderOrder: number, inScene: boolean) =>
    createElement(Surface, {
      key: name, canvasId, inScene, size: [200, 120], renderOrder, materialFactory: name === 'upper' ? upperMaterial : undefined,
      onFrame: (frame) => {
        shown.get(name)?.push({ phase: frame.phase, progress: frame.progress })
        if (name === 'upper') upperFrame?.(frame)
      },
    }, createElement('div', null, name))
  const show = (names: readonly ('lower' | 'upper')[], outOfScene: readonly ('lower' | 'upper')[] = []) => {
    const surfaces = names.map((name) => surface(name, name === 'lower' ? 0 : 1, !outOfScene.includes(name)))
    flushSync(() => root.render(createElement(Fragment, null, ...surfaces)))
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
  pageHolds: readonly DOMRect[] = [],
) {
  const frame: SurfaceFrame = { dtMs, elapsedMs, nowMs: elapsedMs, viewport: host.viewport, items: [], surfaceDrawOrder: new Map(), usesViewport: false, usesKeyLight: false }
  tickSurfaces(frame, surfaces.map(([surface]) => surface), surfaces.map(([, rect]) => rect))
  recordPageHolds(frame.items, pageHolds.map((rect) => ({ rect, section: undefined })), host.viewport)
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

it('holds a Surface back for an overlapping one above it that draws off the canvas, while that one\'s ramp runs on', () => {
  let away = true
  const { host, internal, show, shown } = mountHost('landing-off-canvas', () => () => true, undefined, (frame) => {
    if (away) frame.setPose({ ...frame.basePose, x: frame.basePose.x + 4000 })
  })
  const [lower, upper] = show(['lower', 'upper'])
  if (!lower || !upper) throw new Error('Both Surfaces must register')
  const pair: [RegisteredSurface, DOMRect][] = [[lower, new DOMRect(100, 100, 200, 120)], [upper, new DOMRect(200, 160, 200, 120)]]
  try {
    for (let frame = 1; frame <= 8; frame++) expect(submit(host, pair, frame * 16)).toEqual([])
    expect(lower.hears()).toBe(false)
    expect(upper.hears()).toBe(false)
    expect(shown.get('lower')?.at(-1)).toEqual({ phase: 'gl', progress: 0 })
    expect(shown.get('upper')?.at(-1)).toEqual({ phase: 'gl', progress: 1 })
    away = false
    let landed: (number | false | undefined)[] = []
    for (let frame = 9; landed.length === 0 && frame < 14; frame++) landed = submit(host, pair, frame * 16)
    expect(landed).toEqual([0, 1])
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
})

it('starts a Surface\'s wait afresh on each lift', async () => {
  const { host, internal, show, upper, shown } = await mountUnreadyPair('landing-relift', new Promise(() => {}))
  const lowerOf = (surfaces: RegisteredSurface[]) => {
    const lower = surfaces.find((surface) => surface !== upper)
    if (!lower) throw new Error('The lower Surface must register')
    return lower
  }
  const upperRect = new DOMRect(200, 160, 200, 120)
  const lowerRect = new DOMRect(100, 100, 200, 120)
  try {
    let lower = lowerOf(show(['lower', 'upper']))
    for (let frame = 1; frame <= 6; frame++) expect(submit(host, [[lower, lowerRect], [upper, upperRect]], frame * 16)).toEqual([])
    lower = lowerOf(show(['lower', 'upper'], ['lower']))
    for (let frame = 7; frame <= 10; frame++) submit(host, [[lower, lowerRect], [upper, upperRect]], frame * 16)
    lower = lowerOf(show(['lower', 'upper']))
    const later = LANDING_WAIT_MS * 2
    for (let frame = 1; frame <= 8; frame++) expect(submit(host, [[lower, lowerRect], [upper, upperRect]], later + frame * 16)).toEqual([])
    expect(shown.get('lower')?.at(-1)).toEqual({ phase: 'gl', progress: 0 })
    expect(lower.hears()).toBe(false)
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
})

it('holds a Surface back while it would cover the page copy of a Surface that draws nothing yet, until its own wait reaches the bound', () => {
  const { host, internal, show, shown } = mountHost('landing-page-hold', () => () => true)
  const [lower] = show(['lower'])
  if (!lower) throw new Error('The lower Surface must register')
  const lowerRect = new DOMRect(100, 100, 200, 120)
  const preparing = [new DOMRect(200, 160, 200, 120)]
  const away = [new DOMRect(500, 400, 200, 120)]
  try {
    let landedAt: number | null = null
    let canLandAt: number | null = null
    for (let now = 16; landedAt === null && now < 3000; now += 16) {
      const landed = submit(host, [[lower, lowerRect]], now, 16, () => true, preparing)
      if (canLandAt === null && shown.get('lower')?.at(-1)?.phase === 'gl') canLandAt = now
      if (landed.length > 0) landedAt = now
    }
    if (landedAt === null || canLandAt === null) throw new Error('The lower Surface must reach gl and land')
    expect(landedAt - canLandAt).toBe(LANDING_WAIT_MS)
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
  const apart = mountHost('landing-page-hold-apart', () => () => true)
  const [alone] = apart.show(['lower'])
  if (!alone) throw new Error('The lower Surface must register')
  try {
    let landed: (number | false | undefined)[] = []
    for (let frame = 1; landed.length === 0 && frame < 8; frame++) landed = submit(apart.host, [[alone, lowerRect]], frame * 16, 16, () => true, away)
    expect(landed).toEqual([0])
  } finally {
    apart.host.renderer = null
    apart.internal.setEngine(null)
  }
})

it('lands a Surface at once when it overlaps a page hold or a lifting Surface above it only below the window', () => {
  const acrossFold = new DOMRect(100, window.innerHeight - 60, 200, 120)
  const belowWindow = new DOMRect(150, window.innerHeight + 10, 200, 120)
  const tallPage = new DOMRect(0, 0, 800, window.innerHeight * 3)
  const held = mountHost('landing-below-page-hold', () => () => true)
  sizeViewport(held.host, tallPage, 320)
  const [lower] = held.show(['lower'])
  if (!lower) throw new Error('The lower Surface must register')
  try {
    expect(held.host.viewport.height).toBeGreaterThan(window.innerHeight + 130)
    let landed: (number | false | undefined)[] = []
    for (let frame = 1; landed.length === 0 && frame < 8; frame++) landed = submit(held.host, [[lower, acrossFold]], frame * 16, 16, () => true, [belowWindow])
    expect(landed).toEqual([0])
  } finally {
    held.host.renderer = null
    held.internal.setEngine(null)
  }
  const lifting = mountHost('landing-below-lift', (made) => (made === 0 ? () => true : () => false))
  sizeViewport(lifting.host, tallPage, 320)
  const [first, second] = lifting.show(['lower', 'upper'])
  if (!first || !second) throw new Error('Both Surfaces must register')
  try {
    let landed: (number | false | undefined)[] = []
    for (let frame = 1; landed.length === 0 && frame < 8; frame++) landed = submit(lifting.host, [[first, acrossFold], [second, belowWindow]], frame * 16)
    expect(landed).toEqual([0])
  } finally {
    lifting.host.renderer = null
    lifting.internal.setEngine(null)
  }
})

it('holds the page box of an exclusive Surface that starts preparing after its material failed, once the failed material is dropped', async () => {
  const host = getOrCreateGpuHost('landing-preparing-failed')
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  host.renderer = asGpu<NonNullable<typeof host.renderer>>({})
  sizeViewport(host)
  let refusal: 'preparing' | null = null
  let contentChanged: (() => void) | null = null
  const base = makeCrossingTestEngine()
  internal.setEngine({
    ...base,
    exclusiveContentRefusal: () => refusal,
    observeExclusiveContent: (...[, , onChange]: Parameters<typeof base.observeExclusiveContent>) => {
      contentChanged = onChange
      return () => { contentChanged = null }
    },
  })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  const material = unreadyMaterial(Promise.reject(new Error('pipeline rejected')))
  const holding = () => [...internal.pageHolds].filter((hold) => hold.holding()).length
  try {
    flushSync(() => root.render(createElement(Surface, {
      canvasId: 'landing-preparing-failed', exclusive: true, inScene: true, size: [200, 120], materialFactory: { create: () => material },
    }, createElement('div', null, 'video'))))
    const [surface] = [...internal.surfaces.values()]
    if (!surface) throw new Error('The Surface must register')
    const rect = new DOMRect(100, 100, 200, 120)
    for (let frame = 1; frame <= 3; frame++) submit(host, [[surface, rect]], frame * 16)
    await new Promise((resolve) => setTimeout(resolve, 0))
    submit(host, [[surface, rect]], 64)
    refusal = 'preparing'
    flushSync(() => contentChanged?.())
    submit(host, [[surface, rect]], 80)
    expect(holding()).toBe(1)
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
})

it('keeps an exclusive Surface in the landing law while its content prepares, and drops it when the content is ready or it unmounts', () => {
  const host = getOrCreateGpuHost('landing-preparing')
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  host.renderer = asGpu<NonNullable<typeof host.renderer>>({})
  sizeViewport(host)
  let refusal: 'preparing' | null = 'preparing'
  let contentChanged: (() => void) | null = null
  const base = makeCrossingTestEngine()
  internal.setEngine({
    ...base,
    exclusiveContentRefusal: () => refusal,
    observeExclusiveContent: (...[, , onChange]: Parameters<typeof base.observeExclusiveContent>) => {
      contentChanged = onChange
      return () => { contentChanged = null }
    },
  })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  const render = (drawInScene: boolean) => flushSync(() => root.render(createElement(Surface, {
    canvasId: 'landing-preparing', exclusive: true, inScene: true, drawInScene, size: [200, 120],
  }, createElement('div', null, 'video'))))
  try {
    render(true)
    expect(internal.pageHolds.size).toBe(1)
    render(false)
    expect(internal.pageHolds.size).toBe(0)
    render(true)
    expect(internal.pageHolds.size).toBe(1)
    refusal = null
    flushSync(() => contentChanged?.())
    expect(internal.pageHolds.size).toBe(0)
    refusal = 'preparing'
    flushSync(() => contentChanged?.())
    expect(internal.pageHolds.size).toBe(1)
    flushSync(() => root.unmount())
    expect(internal.pageHolds.size).toBe(0)
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
})
