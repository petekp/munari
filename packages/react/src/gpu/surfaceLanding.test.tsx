// @vitest-environment happy-dom

import { Fragment, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setCaptureEngine, type CrossingPhase } from '@munari/core'
import { syncScrollViewport } from './gpuEngine'
import { getOrCreateGpuHost, hostInternals, type GpuHost, type RegisteredSurface, type SurfaceFrame } from './host'
import { asGpu } from './gpuTestDoubles'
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

function mountHost(canvasId: string, textureReady: (made: number) => () => boolean) {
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
      key: name, canvasId, inScene: true, size: [200, 120], renderOrder,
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

function submit(host: GpuHost, surfaces: readonly [RegisteredSurface, DOMRect][], elapsedMs: number) {
  const frame: SurfaceFrame = { dtMs: 16, elapsedMs, viewport: host.viewport, items: [], surfaceDrawOrder: new Map(), usesViewport: false, usesKeyLight: false }
  for (const [surface, rect] of surfaces) surface.tick(frame, rect)
  const bindings = asGpu<DrawBindings>({})
  const { withheld } = admitDraws(frame.items, false, () => bindings, elapsedMs)
  const encoded = frame.items.filter((item) => !withheld.has(item))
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

it('stops holding a Surface back for one that has lifted longer than the bound', () => {
  const { host, internal, show } = mountHost('landing-overdue', (made) => () => made > 0)
  const [upper] = show(['upper'])
  if (!upper) throw new Error('The upper Surface must register')
  const upperRect = new DOMRect(200, 160, 200, 120)
  try {
    let elapsed = 0
    while (elapsed <= LANDING_WAIT_MS) {
      elapsed += 16
      submit(host, [[upper, upperRect]], elapsed)
    }
    const lower = show(['upper', 'lower']).find((surface) => surface !== upper)
    if (!lower) throw new Error('The lower Surface must register')
    let landed: (number | false | undefined)[] = []
    for (let frame = 0; landed.length === 0 && frame < 5; frame++) {
      elapsed += 16
      landed = submit(host, [[lower, new DOMRect(100, 100, 200, 120)], [upper, upperRect]], elapsed)
    }
    expect(landed).toEqual([0])
    expect(upper.hears()).toBe(false)
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
})
