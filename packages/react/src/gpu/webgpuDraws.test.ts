import { describe, expect, it } from 'vitest'
import type { GpuDrawItem, GpuMaterial } from './gpuDrawTypes'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { createManifestMaterial, unlitSurfaceManifest, type MaterialManifest } from './manifest'
import type { GpuGeometry } from './surfacePlane'
import { mat4Identity } from './math'
import { createSurfacePipeline, DEPTH_TEST_ONLY } from './surfacePipelineDepth'
import { depthSlices, drawBindings, encodeDrawItem, orderDraws } from './webgpuDraws'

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
    indexCount: 54,
    boxIndices: { first: 54, count: 6 },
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
  encodeDrawItem(pass, item, 0, null, drawBindings, false)
  return atDraw
}

function indicesDrawn(cutAtBox: GpuDrawItem['cutAtBox'], isSolid: boolean): readonly number[] {
  const drawn: number[] = []
  const nothing = () => {}
  const pass = asGpu<GPURenderPassEncoder>({
    setPipeline: nothing, setBindGroup: nothing, setIndexBuffer: nothing, setVertexBuffer: nothing,
    drawIndexed: (count: number, _instances = 1, first = 0) => { drawn.push(first, count) },
  })
  const item = asGpu<GpuDrawItem>({ geometry: withExtraAttributes(), material: drawable({}), view: asGpu<GPUTextureView>({}), colorWrite: true, cutAtBox })
  encodeDrawItem(pass, item, 0, null, drawBindings, isSolid)
  return drawn
}

describe('a card with a margin', () => {
  it('leaves its margin undrawn only in a solid frame, where its pad still draws it', () => {
    expect(indicesDrawn('card', true)).toEqual([54, 6])
    for (const wholeMesh of [indicesDrawn('card', false), indicesDrawn('pad', true), indicesDrawn(undefined, true)]) expect(wholeMesh).toEqual([0, 54])
  })
})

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

describe('which Surface lands on top', () => {
  const buildPipelines = async () => {
    const { device } = stubRenderer().renderer
    Object.assign(device, { createRenderPipelineAsync: async () => asGpu<GPURenderPipeline>({}) })
    const vertex = { module: asGpu<GPUShaderModule>({}) }
    const build = (depthWrite: boolean) => createSurfacePipeline(device, { ...DEPTH_TEST_ONLY, depthWrite }, true, { layout: 'auto', vertex })
    return { writes: await build(true), tests: await build(false), foreign: asGpu<GPURenderPipeline>({}) }
  }
  const draw = (owner: string | undefined, pipe: GPURenderPipeline, place: { z?: number; renderOrder?: number } = {}): GpuDrawItem => {
    const modelWorld = mat4Identity()
    modelWorld[14] = place.z ?? 0
    return asGpu<GpuDrawItem>({ owner, modelWorld, renderOrder: place.renderOrder, geometry: withExtraAttributes(), colorWrite: true, material: drawable({ pipelineFor: () => pipe }), view: asGpu<GPUTextureView>({}) })
  }
  const slicesOf = (items: readonly GpuDrawItem[]) => {
    const { of, count } = depthSlices(items, items.map((_, index) => index), drawBindings)
    return { slices: items.map((_, index) => of.get(index)), count }
  }

  it('is the one with the higher renderOrder, however far in front the other stands', async () => {
    const { writes } = await buildPipelines()
    const items = [draw('raised', writes, { renderOrder: 1, z: -200 }), draw('nearer', writes, { z: 200 }), draw('farther', writes)]
    expect(orderDraws(items).baseIndices.map((index) => items[index]?.owner)).toEqual(['farther', 'nearer', 'raised'])
  })

  it('is the later one where an earlier one wrote depth, and a card shares its depth with its own light', async () => {
    const { writes, tests } = await buildPipelines()
    expect(slicesOf([draw('a', writes), draw('a', tests), draw('b', writes), draw('c', tests)])).toEqual({ slices: [0, 0, 1, 2], count: 3 })
  })

  it('needs one depth range while no draw writes depth, and a new one after a pipeline or an owner Munari does not know', async () => {
    const { writes, tests, foreign } = await buildPipelines()
    expect(slicesOf([draw('a', tests), draw('b', tests), draw('c', writes)])).toEqual({ slices: [0, 0, 0], count: 1 })
    expect(slicesOf([draw('a', foreign), draw('b', tests)])).toEqual({ slices: [0, 1], count: 2 })
    expect(slicesOf([draw(undefined, writes), draw(undefined, tests)])).toEqual({ slices: [0, 1], count: 2 })
  })
})
