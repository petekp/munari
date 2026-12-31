// @vitest-environment happy-dom

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FRAME_STEP_CEILING_MS, LANDING_WAIT_MS, setCaptureEngine } from '@munari/core'
import { edgeLight } from './edgeLightEffect'
import { getOrCreateGpuHost, hostInternals, type RegisteredSurface } from './host'
import { asGpu } from './gpuTestDoubles'
import type { GpuDrawItem } from './webgpu'
import { Surface } from './Surface'
import type { SurfaceEffect } from './surfaceEffect'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'
import { SurfaceRevealContext } from './surfaceRevealContext'
import { createRevealSection } from './surfaceRevealSection'
import { landingHarness, roots, sizeViewport, submit, unreadyMaterial } from './surfaceLandingTestHost'

const { mountHost, mountPair, mountUnreadyPair } = landingHarness(flushSync)
const BESIDE: SurfaceEffect = { kind: { ...edgeLight().kind, name: 'beside' }, options: undefined }

beforeEach(() => {
  setCaptureEngine(makeCrossingTestCapture(vi.fn()).engine)
})

afterEach(() => {
  for (const root of roots.splice(0)) flushSync(() => root.unmount())
  setCaptureEngine(null)
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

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

it('lands a released reveal member that covers a page hold within the bound, ramping from zero on its first color draw', () => {
  const host = getOrCreateGpuHost('landing-reveal')
  const section = createRevealSection(() => undefined, host)
  const absent = section.member(host)
  if (!absent) throw new Error('The section refused a member on its own host')
  absent.attach(null)
  const { internal, show, shown } = mountHost('landing-reveal', () => () => true, undefined, undefined, section)
  const [lower] = show(['lower'])
  if (!lower) throw new Error('The lower Surface must register')
  const lowerRect = new DOMRect(100, 100, 200, 120)
  const preparing = [new DOMRect(200, 160, 200, 120)]
  try {
    let now = 0
    for (let frame = 0; frame < 30; frame++) expect(submit(host, [[lower, lowerRect]], (now += 16), 16, () => true, preparing)).toEqual([])
    expect(shown.get('lower')?.at(-1)).toEqual({ phase: 'gl', progress: 0 })
    expect(host.workClaims()).toBe(0)
    section.release()
    const releasedAt = now
    let landedAt: number | null = null
    while (landedAt === null && now < releasedAt + LANDING_WAIT_MS * 2) {
      if (submit(host, [[lower, lowerRect]], (now += 16), 16, () => true, preparing).length > 0) landedAt = now
      else expect(host.workClaims()).toBeGreaterThan(0)
    }
    if (landedAt === null) throw new Error('The released member must land')
    expect(landedAt - releasedAt).toBeLessThanOrEqual(LANDING_WAIT_MS + 32)
    expect(shown.get('lower')?.at(-1)).toEqual({ phase: 'gl', progress: 0 })
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
})

it('stops claiming frames for a held Surface once it draws nowhere in the scene', () => {
  const { host, internal, lower, upper, show } = mountPair('landing-undrawn', () => false)
  const lowerRect = new DOMRect(100, 100, 200, 120)
  try {
    let now = 0
    for (let frame = 0; frame < 10; frame++) expect(submit(host, [[lower, lowerRect], [upper, new DOMRect(200, 160, 200, 120)]], (now += 16))).toEqual([])
    show(['lower'], [], ['lower'])
    for (let frame = 0; frame < 30; frame++) submit(host, [[lower, lowerRect]], (now += 16))
    expect(host.workClaims()).toBe(0)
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

it('withholds what an effect draws beside a card once its reveal section retires', () => {
  const host = getOrCreateGpuHost('landing-edge-light')
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  host.renderer = asGpu<NonNullable<typeof host.renderer>>({})
  host.canvas = document.createElement('canvas')
  sizeViewport(host)
  const section = createRevealSection(() => undefined, host)
  internal.setEngine({
    ...makeCrossingTestEngine(),
    syncSurfaceEffects: ({ gpu }) => {
      if (gpu.effects.has(BESIDE.kind)) return
      gpu.effects.set(BESIDE.kind, { options: undefined, runtime: {
        reach: 0,
        readsKeyLight: false,
        update() {},
        isSettled: () => true,
        prewarm: () => true,
        draws: ({ card }) => ({ behind: [{ ...card, onPassComplete: undefined }], front: [{ ...card, onPassComplete: undefined }] }),
        dispose() {},
      } })
    },
  })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  try {
    flushSync(() => root.render(createElement(SurfaceRevealContext, { value: section }, createElement(Surface, {
      canvasId: 'landing-edge-light', inScene: true, size: [200, 120], effects: [BESIDE],
    }, createElement('div', null, 'card')))))
    const [surface] = [...internal.surfaces.values()]
    if (!surface) throw new Error('The Surface must register')
    const rect = new DOMRect(100, 100, 200, 120)
    let drawn: (number | false | undefined)[] = []
    for (let frame = 1; drawn.length === 0 && frame < 12; frame++) drawn = submit(host, [[surface, rect]], frame * 16)
    expect(drawn).toEqual([0, 0, 0])
    section.open()
    section.retire()
    expect(submit(host, [[surface, rect]], 200)).toEqual([])
  } finally {
    host.renderer = null
    internal.setEngine(null)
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
