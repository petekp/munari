import { describe, expect, it } from 'vitest'
import type { GpuDrawItem, GpuMaterial } from './gpuDrawTypes'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { createManifestMaterial, unlitSurfaceManifest, type MaterialManifest } from './manifest'
import type { GpuGeometry } from './surfacePlane'
import { drawBindings, encodeDrawItem } from './webgpuDraws'

const positions = asGpu<GPUBuffer>({ label: 'positions' })
const uvs = asGpu<GPUBuffer>({ label: 'uvs' })
const VERTICES = 4
const SLOPE = { location: 2, stride: 8 }
const LENS = { location: 3, stride: 4 }
const slope = asGpu<GPUBuffer>({ label: 'extra slot 0', size: VERTICES * SLOPE.stride })
const lens = asGpu<GPUBuffer>({ label: 'extra slot 1', size: VERTICES * LENS.stride })
const otherSurface = asGpu<GPUBuffer>({ label: "another Surface's attribute", size: VERTICES * SLOPE.stride })

function plane(extraBuffers: Map<number, GPUBuffer>): GpuGeometry {
  return asGpu<GpuGeometry>({
    posBuffer: positions,
    uvBuffer: uvs,
    indexBuffer: asGpu<GPUBuffer>({}),
    indexCount: 6,
    vertexCount: VERTICES,
    extraBuffers,
  })
}

const withExtraAttributes = () => plane(new Map([[0, slope], [1, lens]]))

function drawable(material: Partial<GpuMaterial>): GpuMaterial {
  return asGpu<GpuMaterial>({
    usesDynamicFrameOffset: true,
    pipelineFor: () => asGpu<GPURenderPipeline>({}),
    ensureBindGroup: () => asGpu<GPUBindGroup>({}),
    ...material,
  })
}

/** Draws `material` on `geometry` into a pass whose slots start as `bound`; returns the buffers each slot held at `drawIndexed`, or null when nothing drew. */
function vertexInputsAtDraw(material: GpuMaterial, geometry: GpuGeometry, bound = new Map<number, GPUBuffer>()): Map<number, string | undefined> | null {
  let atDraw: Map<number, string | undefined> | null = null
  const pass = asGpu<GPURenderPassEncoder>({
    setPipeline() {},
    setBindGroup() {},
    setIndexBuffer() {},
    setVertexBuffer(slot: number, buffer: GPUBuffer | null) {
      if (buffer) bound.set(slot, buffer)
      else bound.delete(slot)
    },
    drawIndexed() {
      atDraw = new Map([...bound].sort(([a], [b]) => a - b).map(([slot, buffer]) => [slot, buffer.label]))
    },
  })
  const item = asGpu<GpuDrawItem>({ geometry, material, view: asGpu<GPUTextureView>({}), colorWrite: true })
  encodeDrawItem(pass, item, 0, null, drawBindings)
  return atDraw
}

describe('encodeDrawItem vertex inputs', () => {
  it('draws a material that declares no extra location from the plane position and uv, though the plane holds extra attributes', () => {
    expect(vertexInputsAtDraw(drawable({}), withExtraAttributes())).toEqual(new Map([[0, 'positions'], [1, 'uvs']]))
  })

  it('feeds each declared location from the extra attribute set as slot location minus 2', () => {
    expect(vertexInputsAtDraw(drawable({ extraAttributes: [SLOPE, LENS] }), withExtraAttributes()))
      .toEqual(new Map([[0, 'positions'], [1, 'uvs'], [2, 'extra slot 0'], [3, 'extra slot 1']]))
  })

  it('encodes nothing for a material whose declared location has no attribute set, rather than reading what an earlier draw left bound', () => {
    expect(vertexInputsAtDraw(drawable({ extraAttributes: [SLOPE] }), plane(new Map()), new Map([[2, otherSurface]]))).toBeNull()
  })

  it('encodes nothing for a material whose declared location holds other than one stride per vertex', () => {
    const short = asGpu<GPUBuffer>({ label: 'short', size: (VERTICES - 1) * SLOPE.stride })
    const wideItems = asGpu<GPUBuffer>({ label: 'wide items', size: VERTICES * (SLOPE.stride + 4) })
    expect(vertexInputsAtDraw(drawable({ extraAttributes: [SLOPE] }), plane(new Map([[0, short]])))).toBeNull()
    expect(vertexInputsAtDraw(drawable({ extraAttributes: [SLOPE] }), plane(new Map([[0, wideItems]])))).toBeNull()
  })

  it('feeds every shader location from its own buffer when the manifest lists its attributes out of location order', async () => {
    const { renderer } = stubRenderer()
    const vertexStates: GPUVertexState[] = []
    Object.assign(renderer.device, {
      createRenderPipelineAsync: async (descriptor: GPURenderPipelineDescriptor) => {
        vertexStates.push(descriptor.vertex)
        return asGpu<GPURenderPipeline>({})
      },
    })
    const shuffled: MaterialManifest = {
      ...unlitSurfaceManifest,
      name: 'shuffled-attributes',
      attributes: [
        { name: 'aLens', location: 3, format: 'float32', stride: LENS.stride },
        { name: 'uv', location: 1, format: 'float32x2', stride: 8 },
        { name: 'aSlope', location: 2, format: 'float32x2', stride: SLOPE.stride },
        { name: 'position', location: 0, format: 'float32x3', stride: 12 },
      ],
    }
    const material = createManifestMaterial(renderer, shuffled)
    await material.ready
    const slots = vertexInputsAtDraw(material, withExtraAttributes())
    const buffers = [...(vertexStates[0]?.buffers ?? [])]
    const readByLocation = new Map(buffers.map((layout, slot) => [[...(layout?.attributes ?? [])][0]?.shaderLocation, slots?.get(slot)]))
    expect(readByLocation).toEqual(new Map([[0, 'positions'], [1, 'uvs'], [2, 'extra slot 0'], [3, 'extra slot 1']]))
  })
})
