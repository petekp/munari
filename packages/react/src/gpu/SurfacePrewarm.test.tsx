// @vitest-environment happy-dom
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { makeTestManifest, stubRenderer } from './gpuTestDoubles'
import { getOrCreateGpuHost, hostInternals } from './host'
import type { MaterialManifest } from './manifest'
import { Surface, type SurfaceProps } from './Surface'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'
import { roots, sizeViewport, submit } from './surfaceLandingTestHost'
import type { PrewarmedSurface } from './SurfacePrewarm'
import { createPlaneGeometry, deformGpuGeometry } from './webgpu'

type Values = { readonly v: number }
type CardProps = Partial<SurfaceProps<Values>>

const CARD_RECT = new DOMRect(20, 100, 200, 120)
const SHADOW = { fadeCssShadow: true } as const

beforeEach(() => {
  const fixture = makeCrossingTestCapture(vi.fn())
  fixture.capture.painted = true
  fixture.capture.paintCount = 1
  setCaptureEngine(fixture.engine)
  Object.defineProperty(document, 'getAnimations', { configurable: true, value: () => [] })
})

afterEach(() => {
  for (const root of roots.splice(0)) flushSync(() => root.unmount())
  setCaptureEngine(null)
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'getAnimations')
  document.body.replaceChildren()
})

function mountCanvas(canvasId: string) {
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  const stub = stubRenderer()
  host.renderer = stub.renderer
  host.canvas = document.createElement('canvas')
  sizeViewport(host)
  internal.setEngine({ ...makeCrossingTestEngine(), createPlaneGeometry, deformGpuGeometry })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  return { host, internal, root, ...stub }
}

async function keysBuiltAhead(surfaces: readonly PrewarmedSurface[]) {
  const { host, root, pipelineCacheKeys } = mountCanvas('prewarm-ahead')
  try {
    await new Promise<void>((resolve) => {
      root.render(createElement(Surface.Prewarm, { canvasId: host.id, surfaces, onReady: resolve }))
    })
    return new Set(pipelineCacheKeys)
  } finally {
    host.renderer = null
  }
}

async function keysOfLift(props: CardProps) {
  const { host, internal, root, pipelineCacheKeys } = mountCanvas('prewarm-lift')
  const content = createElement('div', { style: { boxShadow: '0 4px 12px rgba(0, 0, 0, 0.4)' } }, 'Card')
  try {
    for (let frame = 1; frame <= 20; frame++) {
      flushSync(() => root.render(createElement(Surface<Values>, { canvasId: host.id, inScene: true, size: [200, 120], segments: [4, 4], ...props }, content)))
      submit(host, [...internal.surfaces.values()].map((surface) => [surface, CARD_RECT]), frame * 16)
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    return new Set(pipelineCacheKeys)
  } finally {
    host.renderer = null
    internal.setEngine(null)
  }
}

function manifest(name: string, deformsVertices = false): MaterialManifest<Values> {
  return { ...makeTestManifest(name), deformsVertices }
}

const bend: CardProps['onFrame'] = ({ deform }) => { deform((x, y) => ({ x, y, z: 12 * Math.sin(x / 40) })) }

it.each<{ readonly card: string; readonly props: CardProps; readonly named: PrewarmedSurface }>([
  { card: 'a bent page look', props: { shadow: SHADOW, onFrame: bend }, named: { shadow: SHADOW, motion: 'bends' } },
  { card: 'a finish with an edge light', props: { finish: { roughness: 0.4 }, shadow: true, edgeLight: {} }, named: { finish: { roughness: 0.4 }, shadow: true, edgeLight: {} } },
  { card: 'a material', props: { material: manifest('flat'), shadow: SHADOW, edgeLight: {} }, named: { material: manifest('flat'), shadow: SHADOW, edgeLight: {} } },
  { card: 'a material that bends', props: { material: manifest('bent', true), shadow: SHADOW }, named: { material: manifest('bent', true), shadow: SHADOW } },
])('builds every pipeline that the lift of $card asks for', async ({ props, named }) => {
  const asked = await keysOfLift(props)
  const built = await keysBuiltAhead([named])
  expect(asked.size).toBeGreaterThan(1)
  expect([...asked].filter((key) => !built.has(key))).toEqual([])
})
