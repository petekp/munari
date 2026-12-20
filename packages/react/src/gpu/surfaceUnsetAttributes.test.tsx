// @vitest-environment happy-dom

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { getOrCreateGpuHost, hostInternals, type RegisteredSurface } from './host'
import { asGpu } from './gpuTestDoubles'
import type { GpuMaterial } from './webgpu'
import { Surface } from './Surface'
import type { SurfaceStatus } from '../primitives/surface/surfaceStatus'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'
import { roots, sizeViewport, submit } from './surfaceLandingTestHost'

beforeEach(() => {
  setCaptureEngine(makeCrossingTestCapture(vi.fn()).engine)
})

afterEach(() => {
  for (const root of roots.splice(0)) flushSync(() => root.unmount())
  setCaptureEngine(null)
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

const LENS = { location: 2, stride: 8 }

function readyMaterial() {
  return asGpu<GpuMaterial>({
    ready: Promise.resolve(),
    isReady: () => true,
    isPending: () => false,
    usesDynamicFrameOffset: true,
    extraAttributes: [LENS],
    ensureBindGroup: () => null,
    pipelineFor: () => null,
    writeCustomUniforms() {},
    updateFrameUniforms() {},
    dispose() {},
  })
}

async function mountLensBesideCard(canvasId: string, attribute: (vertexCount: number) => Float32Array<ArrayBuffer> | null) {
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  host.renderer = asGpu<NonNullable<typeof host.renderer>>({})
  sizeViewport(host)
  const base = makeCrossingTestEngine()
  internal.setEngine({
    ...base,
    createPlaneGeometry: (...args: Parameters<typeof base.createPlaneGeometry>) => {
      const geometry = base.createPlaneGeometry(...args)
      const extraBuffers = new Map<number, GPUBuffer>()
      const setExtraAttribute = (slot: number, data: Float32Array<ArrayBuffer>) => { extraBuffers.set(slot, asGpu<GPUBuffer>({ size: data.byteLength })) }
      return { ...geometry, extraBuffers, setExtraAttribute }
    },
  })
  const material = readyMaterial()
  const statuses: SurfaceStatus[] = []
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  flushSync(() => root.render([
    createElement(Surface, { key: 'card', canvasId, inScene: true, size: [200, 120], renderOrder: 0 }, createElement('div', null, 'card')),
    createElement(Surface, {
      key: 'lens', canvasId, inScene: true, size: [200, 120], renderOrder: 1, materialFactory: { create: () => material },
      onFrame: (frame) => {
        const data = attribute(frame.geometry.vertexCount)
        if (data) frame.setExtraAttribute(0, data)
      },
      onStatusChange: (status) => statuses.push(status),
    }, createElement('div', null, 'lens')),
  ]))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const [card, lens] = [...internal.surfaces.values()]
  if (!card || !lens) throw new Error('Both Surfaces must register')
  const pair: [RegisteredSurface, DOMRect][] = [[card, new DOMRect(100, 100, 200, 120)], [lens, new DOMRect(200, 160, 200, 120)]]
  const done = () => {
    host.renderer = null
    internal.setEngine(null)
  }
  return { card, lens, pair, host, statuses, done }
}

it('refuses a Surface whose ready material reads an attribute its onFrame left unset, and lands the one beside it at once', async () => {
  const { card, lens, pair, host, statuses, done } = await mountLensBesideCard('attributes-unset', () => null)
  try {
    let landed: (number | false | undefined)[] = []
    for (let frame = 1; landed.length === 0 && frame < 6; frame++) landed = submit(host, pair, frame * 16)
    await Promise.resolve()
    expect(landed).toEqual([0])
    expect(card.hears()).toBe(true)
    expect(lens.hears()).toBe(false)
    expect(lens.drawsInScene()).toBe(false)
    expect(statuses.at(-1)).toMatchObject({ supported: false, reason: 'material-attributes-missing', presentation: 'page' })
  } finally {
    done()
  }
})

it('lifts a Surface whose onFrame sets every attribute its material reads, with no refusal', async () => {
  const { pair, host, statuses, done } = await mountLensBesideCard('attributes-set', (vertexCount) => new Float32Array(vertexCount * 2))
  try {
    let landed: (number | false | undefined)[] = []
    for (let frame = 1; landed.length < 2 && frame < 12; frame++) landed = submit(host, pair, frame * 16)
    await Promise.resolve()
    expect(landed).toEqual([0, 1])
    expect(statuses.some((status) => status.reason === 'material-attributes-missing')).toBe(false)
  } finally {
    done()
  }
})

it('refuses a Surface whose onFrame sets an attribute with fewer values than one per vertex', async () => {
  const { lens, pair, host, statuses, done } = await mountLensBesideCard('attributes-short', (vertexCount) => new Float32Array((vertexCount - 1) * 2))
  try {
    for (let frame = 1; frame < 6; frame++) submit(host, pair, frame * 16)
    await Promise.resolve()
    expect(lens.drawsInScene()).toBe(false)
    expect(statuses.at(-1)).toMatchObject({ supported: false, reason: 'material-attributes-missing', presentation: 'page' })
  } finally {
    done()
  }
})
