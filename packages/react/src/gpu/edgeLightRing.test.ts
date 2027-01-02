// @vitest-environment happy-dom

import { expect, it, vi } from 'vitest'
import { createBorderRingGeometry, hasNoApron } from './edgeLightRing'
import type { SurfaceVertexStage } from './gpuDrawTypes'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { getOrCreateGpuHost } from './host'
import { mat4Identity } from './math'
import { createSurfaceEdgeLight, type EdgeLightFrame } from './surfaceEdgeLightDraw'
import type { GpuDrawItem, GpuGeometry, GpuMaterial } from './webgpu'

function makeFrame(
  material: GpuMaterial,
  geometry: GpuGeometry,
  time: number,
  uvRect?: readonly [number, number, number, number],
): EdgeLightFrame {
  return {
    edgeLight: {},
    card: asGpu<GpuDrawItem>({
      material,
      geometry,
      uvRect,
      size: [200, 120],
      mvp: mat4Identity(),
      modelWorld: mat4Identity(),
      colorWrite: true,
    }),
    raw: asGpu<GPUTextureView>({}),
    fade: { canvasMayDraw: true, targetInScene: true, progress: 1, time },
    key: { position: [0, 0, 480], brightness: 1, color: '#fffaf2' },
    worldToCard: mat4Identity(),
    body: null,
    owner: 'test',
    element: null,
    canvas: document.createElement('canvas'),
    viewport: getOrCreateGpuHost('edge-light-ring-test').viewport,
    items: [],
  }
}

it('builds a valid 16-vertex CCW chamfered hollow border ring', () => {
  const { renderer } = stubRenderer()
  const ring = createBorderRingGeometry(renderer.device)
  expect(ring.vertexCount).toBe(16)
  expect(ring.indexCount).toBe(48)
  for (let i = 0; i < ring.indices.length; i++) {
    expect(ring.indices[i]).toBeGreaterThanOrEqual(0)
    expect(ring.indices[i]).toBeLessThan(16)
  }
  ring.dispose()
})

it('treats only un-aproned uvRect as eligible for the hollow ring', () => {
  expect(hasNoApron(undefined)).toBe(true)
  expect(hasNoApron([0, 0, 1, 1])).toBe(true)
  expect(hasNoApron([0.02, 0.02, 0.96, 0.96])).toBe(false)
})

it('prewarms only the matching ring or full plain-face pipeline and never draws the ring on bent or aproned cards', async () => {
  const { renderer } = stubRenderer()
  const labels: string[] = []
  const origCreate = renderer.device.createRenderPipelineAsync.bind(renderer.device)
  renderer.device.createRenderPipelineAsync = (desc: GPURenderPipelineDescriptor) => {
    if (desc.label) labels.push(desc.label)
    return origCreate(desc)
  }
  const light = createSurfaceEdgeLight(renderer, () => {}, () => {})
  const material = asGpu<GpuMaterial>({
    vertexStage: () => null,
    pipelineFor: () => asGpu<GPURenderPipeline>({}),
    deformsVertices: false,
  })
  const flatGeo = asGpu<GpuGeometry>({ deformed: false })
  const bentGeo = asGpu<GpuGeometry>({ deformed: true })

  await vi.waitFor(() => expect(light.prewarm(material, flatGeo)).toBe(true))
  expect(labels).toContain('munari-edge-light-plain-ring')
  expect(labels).not.toContain('munari-edge-light-plain')

  await vi.waitFor(() => expect(light.prewarm(material, bentGeo)).toBe(true))
  expect(labels).toContain('munari-edge-light-plain')

  // Step fade across two frames so createEdgeFade advances past 0.
  light.draws(makeFrame(material, flatGeo, 0))
  const flatDrawn = light.draws(makeFrame(material, flatGeo, 50))
  expect(flatDrawn).not.toBeNull()
  expect(flatDrawn?.face.geometry).not.toBe(flatGeo)

  const bentDrawn = light.draws(makeFrame(material, bentGeo, 100))
  expect(bentDrawn).not.toBeNull()
  expect(bentDrawn?.face.geometry).toBe(bentGeo)

  const apronDrawn = light.draws(makeFrame(material, flatGeo, 150, [0.02, 0.02, 0.96, 0.96]))
  expect(apronDrawn).not.toBeNull()
  expect(apronDrawn?.face.geometry).toBe(flatGeo)
  light.dispose()
})

it('does not substitute the flat ring while a pending custom vertex stage builds on a bent card', async () => {
  const { renderer } = stubRenderer()
  const origCreate = renderer.device.createRenderPipelineAsync.bind(renderer.device)
  const pendingResolvers = new Map<string, (pipeline: GPURenderPipeline) => void>()
  renderer.device.createRenderPipelineAsync = (desc: GPURenderPipelineDescriptor) => {
    if (desc.label === 'munari-edge-light-plain') {
      return new Promise<GPURenderPipeline>((resolve) => { pendingResolvers.set(desc.label ?? '', resolve) })
    }
    return origCreate(desc)
  }
  const light = createSurfaceEdgeLight(renderer, () => {}, () => {})
  const pendingStage = asGpu<SurfaceVertexStage>({
    key: 'pending',
    bindGroupLayouts: [],
    pipeline: () => new Promise<GPURenderPipeline>(() => {}),
  })
  const plainMat = asGpu<GpuMaterial>({
    vertexStage: () => null,
    pipelineFor: () => asGpu<GPURenderPipeline>({}),
    deformsVertices: false,
  })
  const swapMat = asGpu<GpuMaterial>({
    vertexStage: () => pendingStage,
    pipelineFor: () => asGpu<GPURenderPipeline>({}),
    deformsVertices: false,
  })
  const flatGeo = asGpu<GpuGeometry>({ deformed: false })
  const bentGeo = asGpu<GpuGeometry>({ deformed: true })

  // Warm only the ring pipeline first.
  await vi.waitFor(() => expect(light.prewarm(plainMat, flatGeo)).toBe(true))

  // While the full plain-face stand-in is still pending, bent cards must not draw the flat ring.
  light.draws(makeFrame(swapMat, bentGeo, 0))
  expect(light.draws(makeFrame(swapMat, bentGeo, 50))).toBeNull()

  // Once the full plain stand-in resolves, the bent card fades in using its own geometry.
  pendingResolvers.get('munari-edge-light-plain')?.(asGpu<GPURenderPipeline>({}))
  let time = 100
  await vi.waitFor(() => {
    time += 50
    const drawn = light.draws(makeFrame(swapMat, bentGeo, time))
    expect(drawn).not.toBeNull()
    expect(drawn?.face.geometry).toBe(bentGeo)
  })
  light.dispose()
})
