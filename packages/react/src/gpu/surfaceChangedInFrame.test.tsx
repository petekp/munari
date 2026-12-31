// @vitest-environment happy-dom

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { edgeLight } from './edgeLightEffect'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { getOrCreateGpuHost, hostInternals } from './host'
import { loadPlaneNormals } from './planeAttributes'
import { Surface } from './Surface'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'
import { roots, sizeViewport, submit } from './surfaceLandingTestHost'
import { createPlaneGeometry, deformGpuGeometry, type GpuMaterial } from './webgpu'

const FRAME_MS = 16

let frameTime = 0

beforeEach(async () => {
  const fixture = makeCrossingTestCapture(vi.fn())
  fixture.capture.painted = true
  fixture.capture.paintCount = 1
  setCaptureEngine(fixture.engine)
  Object.defineProperty(document, 'getAnimations', { configurable: true, value: () => [] })
  await loadPlaneNormals()
  await edgeLight().kind.load.settled()
  vi.spyOn(document, 'timeline', 'get').mockImplementation(() => asGpu<DocumentTimeline>({ currentTime: frameTime }))
})

afterEach(() => {
  for (const root of roots.splice(0)) flushSync(() => root.unmount())
  setCaptureEngine(null)
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'getAnimations')
  document.body.replaceChildren()
})

async function changeInFrame(canvasId: string, change: 'remove' | 'resize') {
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  const { renderer } = stubRenderer()
  const live = new Set<GPUBuffer>()
  renderer.device.createBuffer = ({ size }: GPUBufferDescriptor) => {
    const buffer = asGpu<GPUBuffer>({ size, destroy: () => { live.delete(buffer) } })
    live.add(buffer)
    return buffer
  }
  host.renderer = renderer
  host.canvas = document.createElement('canvas')
  sizeViewport(host)
  internal.setEngine({ ...makeCrossingTestEngine(), createPlaneGeometry, deformGpuGeometry })
  const material = asGpu<GpuMaterial>({
    ready: Promise.resolve(),
    isReady: () => true,
    isPending: () => false,
    usesDynamicFrameOffset: true,
    extraAttributes: [{ location: 15, stride: 16, source: 'plane' }],
    ensureBindGroup: () => null,
    pipelineFor: () => null,
    writeCustomUniforms() {},
    updateFrameUniforms() {},
    dispose() {},
  })
  const materialFactory = { create: () => material }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  let frame = 0
  let changed = false
  const render = (height: number | null) => flushSync(() => root.render(height && createElement(Surface, {
    canvasId, inScene: true, size: [200, height], segments: [12, 12], materialFactory, effects: [edgeLight()],
    onFrame: ({ deform }) => {
      deform((x, y) => ({ x, y, z: (12 + frame) * Math.sin(x / 40) }))
      if (frame !== 2 || changed) return
      changed = true
      render(change === 'remove' ? null : 140)
    },
  }, createElement('div', null, 'Sheet'))))
  for (const height of [120, 120]) {
    render(height)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  let drawsOfDestroyedBuffers = 0
  while (frame < 3) {
    frame += 1
    frameTime += FRAME_MS
    internal.beginRenderFrame(frameTime)
    submit(host, [...internal.surfaces.values()].map((surface) => [surface, new DOMRect(20, 100, 200, 120)]), frame * FRAME_MS, FRAME_MS, ({ geometry }) => {
      if (!live.has(geometry.posBuffer) || !live.has(geometry.indexBuffer)) drawsOfDestroyedBuffers += 1
      return true
    })
    internal.endRenderFrame()
  }
  render(null)
  host.renderer = null
  internal.setEngine(null)
  return { changed, drawsOfDestroyedBuffers, buffersLeft: live.size }
}

it.each(['remove', 'resize'] as const)('draws live buffers and frees them all when an onFrame flushes a %s of its own Surface', async (change) => {
  expect(await changeInFrame(`changed-in-frame-${change}`, change)).toEqual({ changed: true, drawsOfDestroyedBuffers: 0, buffersLeft: 0 })
})
