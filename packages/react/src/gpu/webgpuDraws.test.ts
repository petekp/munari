import { describe, expect, it } from 'vitest'
import type { GpuDrawItem, GpuMaterial } from './gpuDrawTypes'
import { asGpu } from './gpuTestDoubles'
import type { GpuGeometry } from './surfacePlane'
import { encodeDrawItem, type DrawBindings } from './webgpuDraws'

const positions = asGpu<GPUBuffer>({ label: 'positions' })
const uvs = asGpu<GPUBuffer>({ label: 'uvs' })
const slope = asGpu<GPUBuffer>({ label: 'extra slot 0' })
const lens = asGpu<GPUBuffer>({ label: 'extra slot 1' })

function planeWithExtraAttributes(): GpuGeometry {
  return asGpu<GpuGeometry>({
    posBuffer: positions,
    uvBuffer: uvs,
    indexBuffer: asGpu<GPUBuffer>({}),
    indexCount: 6,
    extraBuffers: new Map([[0, slope], [1, lens]]),
  })
}

function vertexInputsAtDraw(material: GpuMaterial): (string | undefined)[] {
  const bound = new Map<number, GPUBuffer>()
  let atDraw: (string | undefined)[] = []
  const pass = asGpu<GPURenderPassEncoder>({
    setPipeline() {},
    setBindGroup() {},
    setIndexBuffer() {},
    setVertexBuffer(slot: number, buffer: GPUBuffer | null) {
      if (buffer) bound.set(slot, buffer)
    },
    drawIndexed() {
      atDraw = [...bound.keys()].sort((a, b) => a - b).map((slot) => bound.get(slot)?.label)
    },
  })
  const item = asGpu<GpuDrawItem>({ geometry: planeWithExtraAttributes(), material, colorWrite: true })
  const bindings = asGpu<DrawBindings>({ pipe: asGpu<GPURenderPipeline>({}), bg: asGpu<GPUBindGroup>({}) })
  encodeDrawItem(pass, item, 0, null, () => bindings)
  return atDraw
}

describe('encodeDrawItem vertex inputs', () => {
  it('draws a material that declares no extra location from the plane position and uv, though the plane holds extra attributes', () => {
    expect(vertexInputsAtDraw(asGpu<GpuMaterial>({ usesDynamicFrameOffset: true }))).toEqual(['positions', 'uvs'])
  })

  it('feeds each declared location from the extra attribute set as slot location minus 2', () => {
    expect(vertexInputsAtDraw(asGpu<GpuMaterial>({ usesDynamicFrameOffset: true, extraLocations: [2, 3] })))
      .toEqual(['positions', 'uvs', 'extra slot 0', 'extra slot 1'])
  })
})
