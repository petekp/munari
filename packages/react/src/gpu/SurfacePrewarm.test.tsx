// @vitest-environment happy-dom
import { createElement, Fragment, type ReactElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { captureEngine, setCaptureEngine } from '@munari/core'
import { edgeLight } from './edgeLightEffect'
import { makeTestManifest, stubRenderer } from './gpuTestDoubles'
import { getOrCreateGpuHost, hostInternals } from './host'
import { createManifestDriver, type MaterialManifest } from './manifest'
import { pageShadow } from './pageShadowEffect'
import { Surface, type SurfaceProps } from './Surface'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'
import { roots, sizeViewport, submit } from './surfaceLandingTestHost'
import { selectSurfaceMaterial } from './surfaceMaterialSlot'
import type { PrewarmedSurface } from './SurfacePrewarm'
import { createPlaneGeometry, deformGpuGeometry } from './webgpu'

type Values = { readonly v: number }
type CardProps = Partial<SurfaceProps<Values>>

const CARD_RECT = new DOMRect(20, 100, 200, 120)
const SHADOW = pageShadow({ fadeCssShadow: true })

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
  internal.setEngine({ ...makeCrossingTestEngine(), createPlaneGeometry, deformGpuGeometry, selectSurfaceMaterial })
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

const SHADOWED = createElement('div', { style: { boxShadow: '0 4px 12px rgba(0, 0, 0, 0.4)' } }, 'Card')
const PLAIN = createElement('div', null, 'Card')

function card(canvasId: string, props: CardProps, content: ReactElement = SHADOWED) {
  return createElement(Surface<Values>, { canvasId, size: [200, 120], ...props }, content)
}

let restCount = 0

function restOn({ host, root }: ReturnType<typeof mountCanvas>, cards: readonly ReactElement[]) {
  return new Promise<void>((resolve) => {
    const whenBuilt = createElement(Surface.Prewarm, { key: String(restCount++), canvasId: host.id, surfaces: [], onReady: resolve })
    root.render(createElement(Fragment, null, ...cards, whenBuilt))
  })
}

async function keysBuiltAtRest(props: CardProps, content?: ReactElement) {
  const canvas = mountCanvas('prewarm-rest')
  try {
    await restOn(canvas, [card(canvas.host.id, { ...props, inScene: false }, content)])
    return new Set(canvas.pipelineCacheKeys)
  } finally {
    canvas.host.renderer = null
  }
}

async function keysOfLift(props: CardProps, content?: ReactElement) {
  const { host, internal, root, pipelineCacheKeys } = mountCanvas('prewarm-lift')
  try {
    for (let frame = 1; frame <= 20; frame++) {
      flushSync(() => root.render(card(host.id, { ...props, inScene: true }, content)))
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
  { card: 'a bent page look', props: { effects: [SHADOW], onFrame: bend, segments: [4, 4] }, named: { effects: [SHADOW], motion: 'bends' } },
  { card: 'a finish with an edge light', props: { finish: { roughness: 0.4 }, effects: [pageShadow(), edgeLight()] }, named: { finish: { roughness: 0.4 }, effects: [pageShadow(), edgeLight()] } },
  { card: 'a material', props: { material: manifest('flat'), effects: [SHADOW, edgeLight()] }, named: { material: manifest('flat'), effects: [SHADOW, edgeLight()] } },
  { card: 'a material that bends', props: { material: manifest('bent', true), effects: [SHADOW] }, named: { material: manifest('bent', true), effects: [SHADOW] } },
])('builds every pipeline that the lift of $card asks for', async ({ props, named }) => {
  const asked = await keysOfLift(props)
  const built = await keysBuiltAhead([named])
  expect(asked.size).toBeGreaterThan(1)
  expect([...asked].filter((key) => !built.has(key))).toEqual([])
})

it.each<{ readonly card: string; readonly props: CardProps; readonly content?: ReactElement }>([
  { card: 'a page look', props: {} },
  { card: 'a bent page look', props: { effects: [SHADOW], onFrame: bend, segments: [4, 4] } },
  { card: 'a finish with an edge light', props: { finish: { roughness: 0.4 }, effects: [pageShadow(), edgeLight()] } },
  { card: 'a material', props: { material: manifest('flat'), effects: [SHADOW, edgeLight()] } },
  { card: 'a material with no CSS shadow', props: { material: manifest('plain'), effects: [SHADOW] }, content: PLAIN },
  { card: 'a material that bends', props: { material: manifest('bent', true), effects: [SHADOW], onFrame: () => true, segments: [4, 4] } },
])('builds for $card at rest exactly the pipelines its lift asks for', async ({ props, content }) => {
  const asked = await keysOfLift(props, content)
  const built = await keysBuiltAtRest(props, content)
  expect(asked.size).toBeGreaterThan(0)
  expect([...built].sort()).toEqual([...asked].sort())
})

it('makes one stand-in for resting cards that draw alike', async () => {
  const canvas = mountCanvas('prewarm-equal')
  const { factory } = createManifestDriver(manifest('equal'))
  const create = vi.fn(factory.create)
  const materialFactory = { ...factory, create }
  await restOn(canvas, Array.from({ length: 5 }, (_, index) => createElement(Fragment, { key: index }, card(canvas.host.id, { materialFactory, inScene: false }))))
  expect(create).toHaveBeenCalledTimes(1)
})

it('builds the new look of a card that changes at rest', async () => {
  const canvas = mountCanvas('prewarm-change')
  const look = { inScene: false, finish: { roughness: 0.4 } } as const
  await restOn(canvas, [card(canvas.host.id, look)])
  const before = new Set(canvas.pipelineCacheKeys)
  await restOn(canvas, [card(canvas.host.id, { ...look, finish: { roughness: 0.4, side: 'double' } })])
  expect([...canvas.pipelineCacheKeys].filter((key) => !before.has(key))).not.toEqual([])
})

it('builds nothing for a resting card that no capture engine can lift', async () => {
  setCaptureEngine({ ...captureEngine(), available: () => false })
  expect(await keysBuiltAtRest({ finish: { roughness: 0.4 } })).toEqual(new Set())
})

it('builds the other resting cards when the shader of one cannot be downloaded', async () => {
  const canvas = mountCanvas('prewarm-download')
  const { factory } = createManifestDriver(manifest('missing'))
  const missing: CardProps['materialFactory'] = {
    ...factory,
    create: (renderer) => ({ ...factory.create(renderer), ready: new Promise<void>(() => {}), unavailable: () => true }),
  }
  const alone = await keysBuiltAtRest({ material: manifest('present') })
  await restOn(canvas, [
    createElement(Fragment, { key: 'missing' }, card(canvas.host.id, { materialFactory: missing, inScene: false })),
    createElement(Fragment, { key: 'present' }, card(canvas.host.id, { material: manifest('present'), inScene: false })),
  ])
  expect([...alone].filter((key) => !canvas.pipelineCacheKeys.includes(key))).toEqual([])
})

it('builds nothing for a resting card while its canvas draws', async () => {
  const canvas = mountCanvas('prewarm-busy')
  const stopWork = canvas.host.claimWork()
  const built = restOn(canvas, [card(canvas.host.id, { material: manifest('busy'), inScene: false })])
  await new Promise((resolve) => setTimeout(resolve, 400))
  expect(canvas.pipelineCacheKeys).toEqual([])
  stopWork()
  await built
  expect(canvas.pipelineCacheKeys).not.toEqual([])
})
