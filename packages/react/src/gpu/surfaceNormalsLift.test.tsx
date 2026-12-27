// @vitest-environment happy-dom

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { getOrCreateGpuHost, hostInternals, type RegisteredSurface } from './host'
import { loadPlaneNormals } from './planeAttributes'
import { hasPlaneNormals } from './planeNormals'
import { Surface } from './Surface'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'
import { roots, sizeViewport, submit } from './surfaceLandingTestHost'
import type { SurfaceFrameContext } from './surfaceDom'
import type { ExtraAttribute } from './surfacePlane'
import { createPlaneGeometry, deformGpuGeometry, type GpuGeometry, type GpuMaterial } from './webgpu'

const FRAME_MS = 16
const DIRECTIONS: ExtraAttribute = { location: 15, stride: 16, source: 'plane' }

let frameTime = 0
let lookMs = 1

beforeEach(async () => {
  const fixture = makeCrossingTestCapture(vi.fn())
  fixture.capture.painted = true
  fixture.capture.paintCount = 1
  setCaptureEngine(fixture.engine)
  Object.defineProperty(document, 'getAnimations', { configurable: true, value: () => [] })
  await loadPlaneNormals()
  let nowMs = 0
  lookMs = 1
  vi.spyOn(performance, 'now').mockImplementation(() => (nowMs += lookMs))
  vi.spyOn(document, 'timeline', 'get').mockImplementation(() => asGpu<DocumentTimeline>({ currentTime: frameTime }))
})

afterEach(() => {
  for (const root of roots.splice(0)) flushSync(() => root.unmount())
  setCaptureEngine(null)
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'getAnimations')
  document.body.replaceChildren()
})

function material(extraAttributes: readonly ExtraAttribute[], isReady: () => boolean = () => true) {
  return asGpu<GpuMaterial>({
    ready: Promise.resolve(),
    isReady,
    isPending: () => false,
    usesDynamicFrameOffset: true,
    extraAttributes,
    ensureBindGroup: () => null,
    pipelineFor: () => null,
    writeCustomUniforms() {},
    updateFrameUniforms() {},
    dispose() {},
  })
}

interface FrameOptions { readonly heightAt?: (frame: number) => number; readonly stepped?: boolean; readonly beforeBend?: (order: number, context: SurfaceFrameContext) => void }

/** Mounts `count` Surfaces, each bent by `bendAt` of the frame number. `run` draws frames and answers with the frame each first wrote color on. */
async function mountBent(canvasId: string, count: number, first: GpuMaterial, bendAt: (frame: number) => number, { heightAt = () => 120, stepped = false, beforeBend = () => {} }: FrameOptions = {}) {
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  const { renderer } = stubRenderer()
  const createBuffer = renderer.device.createBuffer.bind(renderer.device)
  renderer.device.createBuffer = (descriptor: GPUBufferDescriptor) => Object.assign(createBuffer(descriptor), { size: descriptor.size })
  host.renderer = renderer
  sizeViewport(host)
  internal.setEngine({ ...makeCrossingTestEngine(), createPlaneGeometry, deformGpuGeometry })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  let frame = 0
  let readsDirections = false
  let materialFactory = { create: () => first }
  const render = () => {
    flushSync(() => root.render(Array.from({ length: count }, (_, i) => createElement(Surface, {
      key: i, canvasId, inScene: true, size: [200, heightAt(frame)], segments: [12, 12], renderOrder: i, materialFactory,
      onFrame: (context) => {
        const depth = bendAt(frame)
        beforeBend(i, context)
        context.deform((x, y) => ({ x, y, z: depth * Math.sin(x / 40) }))
      },
    }, createElement('div', null, 'Sheet')))))
  }
  const show = async (shown: GpuMaterial) => {
    readsDirections = shown.extraAttributes?.includes(DIRECTIONS) ?? false
    materialFactory = { create: () => shown }
    render()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  await show(first)
  const surfaces = [...internal.surfaces.values()]
  expect(surfaces).toHaveLength(count)
  const placed: [RegisteredSurface, DOMRect][] = surfaces.map((surface, i) => [surface, new DOMRect(20 + 260 * i, 100, 200, 120)])
  const landedAt = new Map<number, number>()
  const run = (frames: number) => {
    for (let i = 0; i < frames; i++) {
      frame += 1
      frameTime += FRAME_MS
      render()
      const shown = submit(host, placed, frame * FRAME_MS, FRAME_MS, ({ colorWrite, geometry }) => {
        if (colorWrite && readsDirections) expect(hasPlaneNormals(geometry)).toBe(true)
        return true
      }, [], stepped)
      for (const order of shown) {
        if (order !== undefined && order !== false && !landedAt.has(order)) landedAt.set(order, frame)
      }
    }
    return [...landedAt.values()]
  }
  const done = () => {
    host.renderer = null
    internal.setEngine(null)
  }
  return { run, show, done }
}

it('keeps the page on show while the directions of a bent plane fill in slices, then lifts', async () => {
  const plain = await mountBent('normals-none', 1, material([]), () => 12)
  const [plainAt = Infinity] = plain.run(10)
  plain.done()
  const { run, done } = await mountBent('normals-slices', 1, material([DIRECTIONS]), () => 12)
  try {
    expect(run(plainAt + 3)).toEqual([])
    expect(run(25)).toHaveLength(1)
  } finally {
    done()
  }
})

it('lifts Surfaces whose planes bend anew on every frame after 500 ms, one per frame', async () => {
  const { run, done } = await mountBent('normals-moving', 2, material([DIRECTIONS]), (frame) => 12 + frame)
  try {
    const framesInWait = Math.floor(500 / FRAME_MS)
    expect(run(framesInWait)).toEqual([])
    const landed = run(6)
    expect(landed).toHaveLength(2)
    expect(new Set(landed).size).toBe(2)
  } finally {
    done()
  }
})

it('bends every lifting Surface of a frame before it fills the directions of one', async () => {
  const bent: GpuGeometry[] = []
  const wholeAtLastBend: boolean[] = []
  const { run, done } = await mountBent('normals-after-bends', 2, material([DIRECTIONS]), (frame) => 12 + frame, {
    beforeBend: (order, { geometry, phase }) => {
      bent[order] = geometry
      const [first] = bent
      if (order === 1 && first && phase === 'lifting') wholeAtLastBend.push(hasPlaneNormals(first))
    },
  })
  lookMs = 0.001
  try {
    expect(run(10)).toHaveLength(2)
    expect(wholeAtLastBend).toContain(false)
    expect(wholeAtLastBend).not.toContain(true)
  } finally {
    done()
  }
})

it('fills in slices when the material that reads directions arrives over 500 ms into the lift', async () => {
  const { run, show, done } = await mountBent('normals-late-material', 2, material([], () => false), () => 12)
  try {
    expect(run(Math.ceil(600 / FRAME_MS))).toEqual([])
    await show(material([DIRECTIONS]))
    expect(run(6)).toEqual([])
    expect(run(40)).toHaveLength(2)
  } finally {
    done()
  }
})

it('lifts a Surface that is resized before every frame after 500 ms, also when one frame fills its plane', async () => {
  lookMs = 0.001
  const { run, done } = await mountBent('normals-resized', 1, material([DIRECTIONS]), () => 12, { heightAt: (frame) => 120 + frame })
  try {
    expect(run(Math.floor(500 / FRAME_MS))).toEqual([])
    expect(run(6)).toHaveLength(1)
  } finally {
    done()
  }
})

it('fills the directions at once in a frame the app steps by hand', async () => {
  const landedAt = async (canvasId: string, attributes: readonly ExtraAttribute[]) => {
    const { run, done } = await mountBent(canvasId, 1, material(attributes), () => 12, { stepped: true })
    const landed = run(10)
    done()
    return landed
  }
  expect(await landedAt('normals-stepped', [DIRECTIONS])).toEqual(await landedAt('normals-stepped-none', []))
})
