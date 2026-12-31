import { describe, expect, it, vi } from 'vitest'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import type { GpuDrawItem, SurfaceVertexStage } from './gpuDrawTypes'
import { createSurfacePad } from './surfacePadDraw'
import type { ShadowApartTerms } from './surfaceShadowTerms'
import { mat4Identity } from './math'
import { createPlaneGeometry, deformGpuGeometry, resolveShadowLight, type GpuFrameContext, type GpuMaterial } from './webgpu'
import { computeShadowProjection, createGpuSurfaceShadow } from './surfaceShadow'
import { orderDraws } from './webgpuDraws'

describe('computeShadowProjection & lighting rig', () => {
  it('sizes the shadow quad strictly by active margin and projects smoothly onto z = 0', () => {
    const pointOverhead = [0, 0, 750] as const
    const atRest = computeShadowProjection([340, 200], { x: 0, y: 0, z: 0 }, pointOverhead, 54)
    expect(atRest.visible).toBe(true)
    expect(atRest.cardHalf[0]).toBeCloseTo(170, 0)
    expect(atRest.cardHalf[1]).toBeCloseTo(100, 0)
    expect(atRest.quadHalf[0]).toBeCloseTo(224, 0)
    expect(atRest.quadHalf[1]).toBeCloseTo(154, 0)

    const pointOffAxis = [-200, 150, 750] as const
    const lifted = computeShadowProjection([340, 200], { x: 0, y: 0, z: 32 }, pointOffAxis, 24)
    expect(lifted.visible).toBe(true)
    const centerX = (lifted.verts[0] + lifted.verts[2] + lifted.verts[4] + lifted.verts[6]) * 0.25
    const centerY = (lifted.verts[1] + lifted.verts[3] + lifted.verts[5] + lifted.verts[7]) * 0.25
    expect(centerX).toBeGreaterThan(5)
    expect(centerY).toBeLessThan(-4)

    // Crossing from z = 0 to tiny positive elevation produces zero discontinuous z-offset jump.
    const scaledFlat = computeShadowProjection([340, 200], { x: 0, y: 0, z: 0, sx: 1.2, sy: 0.85 }, pointOverhead, 24)
    const scaledJustLifted = computeShadowProjection([340, 200], { x: 0, y: 0, z: 0.02, sx: 1.2, sy: 0.85 }, pointOverhead, 24)
    expect(scaledFlat.cardHalf[0]).toBeCloseTo(scaledJustLifted.cardHalf[0], 1)
    expect(scaledFlat.cardHalf[1]).toBeCloseTo(scaledJustLifted.cardHalf[1], 1)
    expect(scaledFlat.quadHalf[0]).toBeCloseTo(scaledJustLifted.quadHalf[0], 1)
    expect(scaledFlat.quadHalf[1]).toBeCloseTo(scaledJustLifted.quadHalf[1], 1)
  })

  it('resolves point key uniformly for studio, {}, and partial keys, and null for none', () => {
    const vp = { left: 0, top: 0, width: 1280, height: 800 }
    const studioLight = resolveShadowLight(vp, 'studio')
    expect(studioLight).not.toBeNull()
    expect(resolveShadowLight(vp, {})).toEqual(studioLight)
    expect(resolveShadowLight(vp, { key: { x: 640 } })).toEqual(studioLight)
    expect(resolveShadowLight(vp, 'none')).toBeNull()
    expect(resolveShadowLight(vp, { key: { brightness: 0 } })).toBeNull()
    expect(resolveShadowLight(vp, { key: { x: 640, y: 200, z: 500 } })).toEqual([0, 200, 500])
  })
})

it.each(['flat', 'deformed'] as const)('binds a %s shadow to the current frame buffer', async (shape) => {
  const { renderer, bindGroups } = stubRenderer()
  const initialBuffer = renderer.frameUniformBuffer
  let frameBuffer = initialBuffer
  Object.defineProperty(renderer, 'frameUniformBuffer', { get: () => frameBuffer })
  const shadow = createGpuSurfaceShadow(renderer, {})
  const size = [116, 64] as const
  const cardGeo = createPlaneGeometry(renderer.device, ...size, 4, 4)
  const cardMaterial = asGpu<GpuMaterial>({})
  const deformed = shape === 'deformed'
  if (deformed) deformGpuGeometry(cardGeo, size, (x, y) => ({ x, y, z: 14 * Math.sin(x / 20) }))
  shadow.prewarmDeformed(cardMaterial, cardGeo)

  const state = {
    size,
    viewportSize: [800, 600],
    camera: [600, 1, 0, 0],
    cameraPos: [0, 0, 600],
    radii: [4, 4, 4, 4],
    pose: { x: 0, y: 0, z: 72 },
    light: [-180, 108, 400],
    viewProj: mat4Identity(),
    view: asGpu<GPUTextureView>({}),
    sampler: asGpu<GPUSampler>({}),
    surfaceShare: [1, 1],
    colorWrite: true,
    renderOrder: 0,
    cardMaterial,
    cardGeo,
    worldMat: mat4Identity(),
  } as const

  try {
    const draw = await vi.waitFor(() => {
      const item = shadow.updateDrawItem(state)?.find((part) => Boolean(part.prePass) === deformed)
      if (!item?.view) throw new Error(`The ${shape} shadow is not ready to draw`)
      return { ...item, view: item.view }
    })
    const binding = () => draw.material.ensureBindGroup(draw.view, draw.sampler)
    const original = binding()
    expect(original).not.toBeNull()
    expect(binding()).toBe(original)

    frameBuffer = asGpu<GPUBuffer>({ size: 16384 })
    const resized = binding()
    expect(resized).not.toBe(original)
    const frameBinding = bindGroups.at(-1)?.find(({ binding }) => binding === 0)?.resource
    if (!frameBinding || !('buffer' in frameBinding)) throw new Error('The shadow has no frame buffer binding')
    expect(frameBinding.buffer).toBe(frameBuffer)
    expect(binding()).toBe(resized)
  } finally {
    shadow.dispose()
    cardGeo.dispose()
  }
})

it.each(['flat', 'deformed'] as const)('draws a %s shadow just under its own card at a negative renderOrder', async (shape) => {
  const { renderer } = stubRenderer()
  const shadow = createGpuSurfaceShadow(renderer, {})
  const size = [116, 64] as const
  const cardGeo = createPlaneGeometry(renderer.device, ...size, 4, 4)
  const cardMaterial = asGpu<GpuMaterial>({})
  const deformed = shape === 'deformed'
  if (deformed) deformGpuGeometry(cardGeo, size, (x, y) => ({ x, y, z: 14 * Math.sin(x / 20) }))
  shadow.prewarmDeformed(cardMaterial, cardGeo)
  const state = {
    size,
    viewportSize: [800, 600],
    camera: [600, 1, 0, 0],
    cameraPos: [0, 0, 600],
    radii: [4, 4, 4, 4],
    pose: { x: 0, y: 0, z: 72 },
    light: [-180, 108, 400],
    viewProj: mat4Identity(),
    view: asGpu<GPUTextureView>({}),
    sampler: asGpu<GPUSampler>({}),
    surfaceShare: [1, 1],
    colorWrite: true,
    renderOrder: -2,
    cardMaterial,
    cardGeo,
    worldMat: mat4Identity(),
  } as const

  try {
    const parts = await vi.waitFor(() => {
      const drawn = shadow.updateDrawItem(state)
      if (!drawn?.some((part) => Boolean(part.prePass) === deformed)) throw new Error(`The ${shape} shadow is not ready to draw`)
      return drawn
    })
    const [first] = parts
    if (!first) throw new Error('The shadow drew nothing')
    const card = { ...first, layer: 0, renderOrder: -2 }
    const below = { ...first, layer: 0, renderOrder: -3 }
    const above = { ...first, layer: 0, renderOrder: 0 }
    const items = [above, card, ...parts, below]
    const names = new Map([[above, 'above'], [card, 'card'], [below, 'below'], ...parts.map((part) => [part, 'shadow'] as const)])
    const { baseIndices } = orderDraws(items)
    expect(baseIndices.map((index) => names.get(items[index] ?? first))).toEqual(['below', ...parts.map(() => 'shadow'), 'card', 'above'])
  } finally {
    shadow.dispose()
    cardGeo.dispose()
  }
})

it.each([
  ['keeps', {}, true],
  ['fades', { fadeCssShadow: true }, false],
] as const)('%s the CSS shadow of a card lifted 72 px when the options are %j', async (_, options, drawsLifted) => {
  const { renderer } = stubRenderer()
  const shadow = createGpuSurfaceShadow(renderer, options)
  const draw = (z: number) => shadow.updateDrawItem({
    size: [116, 64],
    viewportSize: [800, 600],
    camera: [600, 1, 0, 0],
    cameraPos: [0, 0, 600],
    radii: [4, 4, 4, 4],
    pose: { x: 0, y: 0, z },
    light: null,
    viewProj: mat4Identity(),
    view: asGpu<GPUTextureView>({}),
    sampler: asGpu<GPUSampler>({}),
    surfaceShare: [1, 1],
    colorWrite: true,
    renderOrder: 0,
    shadowLayers: [{ x: 0, y: 12, blur: 24, spread: 0, color: [0, 0, 0, 0.3] }],
  })
  try {
    await vi.waitFor(() => {
      if (!shadow.isReady()) throw new Error('The shadow material is not ready')
    })
    expect(draw(0)).not.toBeNull()
    expect(draw(72) !== null).toBe(drawsLifted)
  } finally {
    shadow.dispose()
  }
})

it.each(['flat', 'deformed'] as const)('queues no buffer writes for a %s shadow on a frame that changes nothing', async (shape) => {
  const { renderer } = stubRenderer()
  const shadow = createGpuSurfaceShadow(renderer, {})
  const size = [116, 64] as const
  const cardGeo = createPlaneGeometry(renderer.device, ...size, 4, 4)
  const cardMaterial = asGpu<GpuMaterial>({})
  const deformed = shape === 'deformed'
  if (deformed) deformGpuGeometry(cardGeo, size, (x, y) => ({ x, y, z: 14 * Math.sin(x / 20) }))
  shadow.prewarmDeformed(cardMaterial, cardGeo)
  const draw = (z: number) => shadow.updateDrawItem({
    size,
    viewportSize: [800, 600],
    camera: [600, 1, 0, 0],
    cameraPos: [0, 0, 600],
    radii: [4, 4, 4, 4],
    pose: { x: 0, y: 0, z },
    light: [-180, 108, 400],
    viewProj: mat4Identity(),
    view: asGpu<GPUTextureView>({}),
    sampler: asGpu<GPUSampler>({}),
    surfaceShare: [1, 1],
    colorWrite: true,
    renderOrder: 0,
    cardMaterial,
    cardGeo,
    worldMat: mat4Identity(),
  })
  try {
    await vi.waitFor(() => {
      if (!draw(72)?.some((part) => Boolean(part.prePass) === deformed)) throw new Error(`The ${shape} shadow is not ready to draw`)
    })
    const flush = () => renderer.render([], asGpu<GpuFrameContext>({}), () => {})
    flush()
    const writeBuffer = vi.spyOn(renderer.device.queue, 'writeBuffer')
    draw(72)
    flush()
    expect(writeBuffer).not.toHaveBeenCalled()
    draw(80)
    flush()
    expect(writeBuffer).toHaveBeenCalled()
  } finally {
    shadow.dispose()
    cardGeo.dispose()
  }
})

it("redraws a bent card's shadow mask only after its light or positions change", async () => {
  const { renderer } = stubRenderer()
  const shadow = createGpuSurfaceShadow(renderer, {})
  const size = [116, 64] as const
  const cardGeo = createPlaneGeometry(renderer.device, ...size, 4, 4)
  const cardMaterial = asGpu<GpuMaterial>({
    shadowMask: { pipeline: () => asGpu<GPURenderPipeline>({}), failed: () => false, bindGroups: () => [] },
  })
  const bend = (depth: number) => deformGpuGeometry(cardGeo, size, (x, y) => ({ x, y, z: depth * Math.sin(x / 20) }))
  bend(14)
  shadow.prewarmDeformed(cardMaterial, cardGeo)
  const state = {
    size,
    viewportSize: [800, 600],
    camera: [600, 1, 0, 0],
    cameraPos: [0, 0, 600],
    radii: [4, 4, 4, 4],
    pose: { x: 0, y: 0, z: 72 },
    light: [-180, 108, 400],
    viewProj: mat4Identity(),
    view: asGpu<GPUTextureView>({}),
    sampler: asGpu<GPUSampler>({}),
    surfaceShare: [1, 1],
    colorWrite: true,
    renderOrder: 0,
    cardMaterial,
    cardGeo,
    worldMat: mat4Identity(),
  } as const
  const pass = asGpu<GPURenderPassEncoder>({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, drawIndexed() {}, draw() {}, end() {} })
  const encoder = asGpu<GPUCommandEncoder>({ beginRenderPass: () => pass })
  let frame = 0
  const maskPass = (input: Parameters<typeof shadow.updateDrawItem>[0] = state) => {
    frame += 1
    const clocked = { ...input, camera: [600, 1, frame / 60, 1 / 60] as const }
    return shadow.updateDrawItem(clocked)?.find((part) => part.prePass)?.prePass
  }

  try {
    const first = await vi.waitFor(() => {
      const prePass = maskPass()
      if (!prePass) throw new Error('The silhouette shadow is not ready to draw')
      return prePass
    })
    expect(maskPass()).toBeDefined()
    first(encoder, () => true)
    expect(maskPass()).toBeUndefined()

    const moved = { ...state, light: [-160, 108, 400] as const }
    const relit = maskPass(moved)
    expect(relit).toBeDefined()
    relit?.(encoder, () => true)
    expect(maskPass(moved)).toBeUndefined()

    bend(10)
    const rebent = maskPass(moved)
    expect(rebent).toBeDefined()
    rebent?.(encoder, () => true)
    expect(maskPass(moved)).toBeUndefined()
  } finally {
    shadow.dispose()
    cardGeo.dispose()
  }
})

it('casts the plane shadow for a card whose shader moves vertices but offers no mask pipeline', async () => {
  const { renderer } = stubRenderer()
  const shadow = createGpuSurfaceShadow(renderer, {})
  const size = [116, 64] as const
  const cardGeo = createPlaneGeometry(renderer.device, ...size, 4, 4)
  const cardMaterial = asGpu<GpuMaterial>({ deformsVertices: true })
  shadow.prewarmDeformed(cardMaterial, cardGeo)
  const draw = () => shadow.updateDrawItem({
    size,
    viewportSize: [800, 600],
    camera: [600, 1, 0, 0],
    cameraPos: [0, 0, 600],
    radii: [4, 4, 4, 4],
    pose: { x: 0, y: 0, z: 72 },
    light: [-180, 108, 400],
    viewProj: mat4Identity(),
    view: asGpu<GPUTextureView>({}),
    sampler: asGpu<GPUSampler>({}),
    surfaceShare: [1, 1],
    colorWrite: true,
    renderOrder: 0,
    cardMaterial,
    cardGeo,
    worldMat: mat4Identity(),
  })
  try {
    await vi.waitFor(() => {
      if (!shadow.isReady() || !draw()) throw new Error('The shadow is not ready to draw')
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    const parts = draw()
    expect(parts).not.toBeNull()
    expect(parts?.some((part) => part.prePass)).toBe(false)
  } finally {
    shadow.dispose()
    cardGeo.dispose()
  }
})

it('settles a bent card\'s shadow whose mask pipeline failed to compile', async () => {
  const { renderer } = stubRenderer()
  const shadow = createGpuSurfaceShadow(renderer, {})
  const cardGeo = createPlaneGeometry(renderer.device, 116, 64, 4, 4)
  const cardMaterial = asGpu<GpuMaterial>({ deformsVertices: true, shadowMask: { pipeline: () => null, failed: () => true, bindGroups: () => [] } })
  shadow.prewarmDeformed(cardMaterial, cardGeo)
  try {
    await vi.waitFor(() => {
      if (!shadow.isReady()) throw new Error('The shadow never settled')
    })
    expect(shadow.isReady()).toBe(true)
  } finally {
    shadow.dispose()
    cardGeo.dispose()
  }
})

it('queues no pad buffer write for fade terms that did not change', async () => {
  const view = asGpu<GPUTextureView>({})
  const sampler = asGpu<GPUSampler>({})
  const terms: ShadowApartTerms = { weight: 0.5, twinShare: [1, 1], twinOrigin: [0, 0], shadowed: view, unshadowed: view, sampler }
  const { renderer } = stubRenderer()
  const pad = createSurfacePad(renderer, () => {})
  const stage = asGpu<SurfaceVertexStage>({ key: 'pad-stage', bindGroupLayouts: [], pipeline: async () => asGpu<GPURenderPipeline>({}) })
  const material = asGpu<GpuMaterial>({ vertexStage: () => stage })
  const card = asGpu<GpuDrawItem>({ material, sampler })
  await vi.waitFor(() => {
    if (!pad.drawsUnder(material)) throw new Error('The pad pipelines have not built')
  })
  const writes = vi.spyOn(renderer.device.queue, 'writeBuffer')
  pad.item(card, view, terms)
  expect(writes).toHaveBeenCalledTimes(1)
  pad.item(card, view, terms)
  expect(writes).toHaveBeenCalledTimes(1)
  pad.item(card, view, { ...terms, weight: 0.25 })
  expect(writes).toHaveBeenCalledTimes(2)
  pad.dispose()
})
