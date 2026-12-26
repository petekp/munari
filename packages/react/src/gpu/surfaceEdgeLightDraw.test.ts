import { expect, it, vi } from 'vitest'
import type { SurfaceVertexStage } from './gpuDrawTypes'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { mat4Identity } from './math'
import { createSurfaceEdgeLight, type EdgeLightFrame } from './surfaceEdgeLightDraw'
import type { GpuDrawItem, GpuGeometry, GpuMaterial } from './webgpu'

const stage = asGpu<SurfaceVertexStage>({ key: 'stage', bindGroupLayouts: [], pipeline: async () => asGpu<GPURenderPipeline>({}) })
const flat = asGpu<GpuMaterial>({ vertexStage: () => stage, pipelineFor: () => asGpu<GPURenderPipeline>({}) })

function frameOf(material: GpuMaterial, deformed = false): EdgeLightFrame {
  return {
    edgeLight: {},
    card: asGpu<GpuDrawItem>({ material, geometry: asGpu<GpuGeometry>({ deformed }), modelWorld: mat4Identity(), colorWrite: true }),
    raw: asGpu<GPUTextureView>({}),
    fade: { canvasMayDraw: true, targetInScene: true, progress: 1, time: 0 },
    key: { position: [0, 0, 480], brightness: 1 },
    cameraZ: 1000,
    worldToCard: mat4Identity(),
    body: null,
  }
}

async function edgeLightFor(material: GpuMaterial) {
  const light = createSurfaceEdgeLight(stubRenderer().renderer, () => {})
  await vi.waitFor(() => expect(light.drawsWith(material)).toBeDefined())
  return light
}

it('lights the ground under a flat card and only the face of a bent one', async () => {
  const light = await edgeLightFor(flat)
  const straight = light.draws(frameOf(flat))
  expect(straight?.glow).not.toBeNull()
  expect(straight?.face).toBeDefined()
  const bent = light.draws(frameOf(flat, true))
  expect(bent?.glow).toBeNull()
  expect(bent?.face).toBeDefined()
})

it('draws nothing while the page copy still shows', async () => {
  const light = await edgeLightFor(flat)
  const frame = frameOf(flat)
  expect(light.draws({ ...frame, fade: { ...frame.fade, canvasMayDraw: false } })).toBeNull()
})

it('draws nothing with the key light off', async () => {
  const light = await edgeLightFor(flat)
  expect(light.draws({ ...frameOf(flat), key: null })).toBeNull()
})

it('gives no light to a material that moves its vertices and shares no vertex stage', async () => {
  const material = asGpu<GpuMaterial>({ vertexStage: () => null, deformsVertices: true, pipelineFor: () => asGpu<GPURenderPipeline>({}) })
  const light = await edgeLightFor(material)
  expect(light.drawsWith(material)).toBe(false)
  expect(light.draws(frameOf(material))).toBeNull()
})

it('keeps the light on while the pipeline of a changed vertex stage builds', async () => {
  const light = await edgeLightFor(flat)
  const next = asGpu<SurfaceVertexStage>({ key: 'next', bindGroupLayouts: [], pipeline: () => new Promise<GPURenderPipeline>(() => {}) })
  const changed: GpuMaterial = { ...flat, vertexStage: () => next }
  expect(light.draws(frameOf(flat))).not.toBeNull()
  expect(light.drawsWith(changed)).toBeUndefined()
  let time = 0
  await vi.waitFor(() => {
    time += 16
    const frame = frameOf(changed)
    expect(light.draws({ ...frame, fade: { ...frame.fade, time } })).not.toBeNull()
  })
})
