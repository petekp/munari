// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DomPaintReceipt, DomTextureSource } from '@munari/core'
import { createBackdropBlur } from './backdropBlur'
import { computeBackdropCacheKey } from './backdropCacheKey'
import type { GpuDrawItem, GpuMaterial } from './gpuDrawTypes'
import { createGpuSurfaceTexture, type GpuFrameContext } from './gpuGeometry'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { createManifestMaterial, unlitSurfaceManifest } from './manifest'
import { mat4Identity } from './math'
import { drawBindings } from './webgpuDraws'
import { createFrameTail, createGpuRenderer } from './webgpu'

const stubBind = (item: GpuDrawItem) => drawBindings(item)
const oneSlice = { count: 1, of: new Map<number, number>() }

function makePaint(generation: number): DomPaintReceipt {
  return {
    frame: { sourceId: 1, generation },
    paintedSize: [128, 128],
    anchors: { status: 'measured', boxes: {} },
    storeSize: [128, 128],
    boxStore: [128, 128],
    changesDuringPaint: 0,
    read: generation,
    readAt: generation,
  }
}

function makeSource(width = 128, height = 128): DomTextureSource {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return asGpu<DomTextureSource>({
    canvas,
    paintPlacement: () => ({ origin: [0, 0], footprint: [1, 1], pitch: [1, 1] }),
  })
}

function makeGeometry(bounds = { minX: -0.2, minY: -0.2, minZ: 0, maxX: 0.2, maxY: 0.2, maxZ: 0 }) {
  return asGpu<GpuDrawItem['geometry']>({
    bounds,
    indexCount: 6,
    boxIndices: { first: 0, count: 6 },
    deformed: false,
    positionsVersion: 1,
    posBuffer: asGpu<GPUBuffer>({}),
    uvBuffer: asGpu<GPUBuffer>({}),
    indexBuffer: asGpu<GPUBuffer>({}),
    extraBuffers: new Map(),
  })
}

function makeMaterial(overrides: Partial<GpuMaterial> = {}): GpuMaterial {
  const pipe = asGpu<GPURenderPipeline>({})
  const bg = asGpu<GPUBindGroup>({})
  return {
    ready: Promise.resolve(),
    isReady: () => true,
    writeCustomUniforms: () => {},
    ensureBindGroup: () => bg,
    pipelineFor: () => pipe,
    updateFrameUniforms: () => {},
    dispose: () => {},
    ...overrides,
  }
}

function makeItem(view: GPUTextureView | null, material: GpuMaterial, x = 0, y = 0, extra: Partial<GpuDrawItem> = {}): GpuDrawItem {
  const mvp = mat4Identity()
  mvp[12] = x
  mvp[13] = y
  return {
    geometry: makeGeometry(),
    material,
    view,
    sampler: asGpu<GPUSampler>({}),
    modelWorld: mat4Identity(),
    mvp,
    size: [100, 100],
    radii: [0, 0, 0, 0],
    colorWrite: true,
    ...extra,
  }
}

function makeBlurHarness() {
  const stub = stubRenderer()
  const scissors: [number, number, number, number][] = []
  const baseDevice = stub.renderer.device
  const queue = baseDevice.queue
  const rawCreateBuffer = baseDevice.createBuffer.bind(baseDevice)
  const rawCreateTexture = baseDevice.createTexture.bind(baseDevice)
  const device = asGpu<GPUDevice>({
    ...baseDevice,
    createBindGroupLayout: baseDevice.createBindGroupLayout.bind(baseDevice),
    createBindGroup: baseDevice.createBindGroup.bind(baseDevice),
    createShaderModule: () => asGpu<GPUShaderModule>({}),
    createPipelineLayout: () => asGpu<GPUPipelineLayout>({}),
    createRenderPipelineAsync: async () => asGpu<GPURenderPipeline>({}),
    createSampler: baseDevice.createSampler.bind(baseDevice),
    createBuffer: rawCreateBuffer,
    createTexture: rawCreateTexture,
    queue,
  })
  const encoder = asGpu<GPUCommandEncoder>({
    beginRenderPass: () => {
      stub.ops.renderPasses += 1
      return asGpu<GPURenderPassEncoder>({
        setPipeline: () => {},
        setScissorRect: (x: number, y: number, w: number, h: number) => {
          scissors.push([x, y, w, h])
        },
        setBindGroup: () => {},
        draw: () => {},
        end: () => {},
      })
    },
  })
  return { stub, device, encoder, scissors }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('backdropBlur caching and scroll-band crop scoping', () => {
  it('hits the cache on moving glass inside the cached region and invalidates on in-place syncUpload, pose, region expansion, and abort', async () => {
    const { stub, device, encoder } = makeBlurHarness()
    const renderer = { ...stub.renderer, device }
    const bgMat = unlitSurfaceManifest.name
    expect(bgMat).toBe('unlit-surface')
    const compiled = createManifestMaterial(renderer, unlitSurfaceManifest)
    await compiled.ready

    const bgTex = createGpuSurfaceTexture(renderer)
    const src = makeSource()
    bgTex.syncUpload(src, makePaint(1), false)
    const view1 = bgTex.view('rgba8unorm')!

    const glassMat = makeMaterial({ needsBackdrop: true })
    const bgItem = makeItem(view1, compiled, 0, 0)
    const wideGlassGeo = makeGeometry({ minX: -0.3, minY: -0.2, minZ: 0, maxX: 0.3, maxY: 0.2, maxZ: 0 })
    const glassA = makeItem(asGpu<GPUTextureView>({}), glassMat, 0, 0, { geometry: wideGlassGeo })
    const glassB = makeItem(asGpu<GPUTextureView>({}), glassMat, 0.02, 0)
    const glassFar = makeItem(asGpu<GPUTextureView>({}), glassMat, 0.8, 0.8)

    const engine = await createBackdropBlur(device, 'bgra8unorm', asGpu<GPUBindGroupLayout>({}), asGpu<GPUSampler>({}))
    const sourceTex = asGpu<GPUTexture>({ createView: () => asGpu<GPUTextureView>({}) })

    // Frame 1: miss -> encodes copy + downsample passes
    stub.resetOps()
    engine.encode(encoder, sourceTex, 800, 600, [bgItem, glassA], [0], [1], 1, false, null, 800, stubBind, oneSlice)
    engine.settle(true)
    const missPasses = stub.ops.renderPasses
    expect(missPasses).toBeGreaterThanOrEqual(2)

    // Frame 2: moving glass within the padded crop region -> cache hit (0 blur passes, 0 cropUv writes)
    stub.resetOps()
    engine.encode(encoder, sourceTex, 800, 600, [bgItem, glassB], [0], [1], 1, false, null, 800, stubBind, oneSlice)
    engine.settle(true)
    expect(stub.ops.renderPasses).toBe(0)
    expect(stub.ops.bufferWrites).toBe(0)

    // Frame 3: in-place syncUpload on the SAME GPUTextureView identity -> must invalidate and re-blur
    bgTex.syncUpload(src, makePaint(2), false)
    expect(bgTex.view('rgba8unorm')).toBe(view1)
    stub.resetOps()
    engine.encode(encoder, sourceTex, 800, 600, [bgItem, glassB], [0], [1], 1, false, null, 800, stubBind, oneSlice)
    engine.settle(true)
    expect(stub.ops.renderPasses).toBe(missPasses)

    // Frame 4: base pose change -> must invalidate
    const movedBg = makeItem(view1, compiled, 0.1, 0)
    stub.resetOps()
    engine.encode(encoder, sourceTex, 800, 600, [movedBg, glassB], [0], [1], 1, false, null, 800, stubBind, oneSlice)
    engine.settle(true)
    expect(stub.ops.renderPasses).toBe(missPasses)

    // Frame 5: glass moves outside cached padded region -> must invalidate
    stub.resetOps()
    engine.encode(encoder, sourceTex, 800, 600, [movedBg, glassFar], [0], [1], 1, false, null, 800, stubBind, oneSlice)
    engine.settle(true)
    expect(stub.ops.renderPasses).toBe(missPasses)

    // Frame 6: aborted render (settle(false)) -> next frame must re-encode
    const movedBg2 = makeItem(view1, compiled, 0.2, 0)
    stub.resetOps()
    engine.encode(encoder, sourceTex, 800, 600, [movedBg2, glassFar], [0], [1], 1, false, null, 800, stubBind, oneSlice)
    engine.settle(false)
    expect(stub.ops.renderPasses).toBe(missPasses)

    stub.resetOps()
    engine.encode(encoder, sourceTex, 800, 600, [movedBg2, glassFar], [0], [1], 1, false, null, 800, stubBind, oneSlice)
    engine.settle(true)
    expect(stub.ops.renderPasses).toBe(missPasses)

    // Frame 7: pipeline identity change ONLY (same view, geometry, sampler, mvp) -> must invalidate (#1)
    const frontCull = createManifestMaterial(renderer, { ...unlitSurfaceManifest, cullMode: 'front' })
    await frontCull.ready
    const swappedBg: GpuDrawItem = { ...movedBg2, material: frontCull }
    stub.resetOps()
    engine.encode(encoder, sourceTex, 800, 600, [swappedBg, glassFar], [0], [1], 1, false, null, 800, stubBind, oneSlice)
    engine.settle(true)
    expect(stub.ops.renderPasses).toBe(missPasses)

    // Frame 8: indexBuffer replacement via drawTriangles() -> must invalidate (#2)
    const replacedGeo = makeGeometry()
    const replacedBg = makeItem(view1, frontCull, 0.2, 0, { geometry: replacedGeo })
    stub.resetOps()
    engine.encode(encoder, sourceTex, 800, 600, [replacedBg, glassFar], [0], [1], 1, false, null, 800, stubBind, oneSlice)
    engine.settle(true)
    expect(stub.ops.renderPasses).toBe(missPasses)
    replacedGeo.indexBuffer = asGpu<GPUBuffer>({})
    stub.resetOps()
    engine.encode(encoder, sourceTex, 800, 600, [replacedBg, glassFar], [0], [1], 1, false, null, 800, stubBind, oneSlice)
    engine.settle(true)
    expect(stub.ops.renderPasses).toBe(missPasses)

    // Frame 9: depth slice change -> must invalidate (#2)
    stub.resetOps()
    engine.encode(encoder, sourceTex, 800, 600, [replacedBg, glassFar], [0], [1], 1, false, null, 800, stubBind, { count: 2, of: new Map([[0, 1]]) })
    engine.settle(true)
    expect(stub.ops.renderPasses).toBe(missPasses)

    engine.dispose()
    bgTex.dispose()
    frontCull.dispose()
    compiled.dispose()
  })

  it('returns null from computeBackdropCacheKey for every ineligible condition', async () => {
    const stub = stubRenderer()
    const unlit = createManifestMaterial(stub.renderer, unlitSurfaceManifest)
    await unlit.ready
    const tex = createGpuSurfaceTexture(stub.renderer)
    tex.syncUpload(makeSource(), makePaint(1), false)
    const trackedView = tex.view('rgba8unorm')!

    const base = { width: 800, height: 600, dpr: 1, isSolid: false, band: null, baseIndices: [0], bind: stubBind, slices: oneSlice }
    const good = makeItem(trackedView, unlit)
    expect(computeBackdropCacheKey({ ...base, items: [good] })).not.toBeNull()

    // (a) non-unlit custom material
    expect(computeBackdropCacheKey({ ...base, items: [makeItem(trackedView, makeMaterial())] })).toBeNull()
    // (b) deformed geometry
    const deformedGeo = makeGeometry()
    deformedGeo.deformed = true
    expect(computeBackdropCacheKey({ ...base, items: [makeItem(trackedView, unlit, 0, 0, { geometry: deformedGeo })] })).toBeNull()
    // (c) deformsVertices material
    expect(computeBackdropCacheKey({ ...base, items: [makeItem(trackedView, makeMaterial({ deformsVertices: true }))] })).toBeNull()
    // (d) prePass present
    expect(computeBackdropCacheKey({ ...base, items: [makeItem(trackedView, unlit, 0, 0, { prePass: () => {} })] })).toBeNull()
    // (e) extraBindGroups non-empty
    const unlitWithExtras = { ...unlit, extraBindGroups: () => [asGpu<GPUBindGroup>({})] }
    expect(computeBackdropCacheKey({ ...base, items: [makeItem(trackedView, unlitWithExtras)] })).toBeNull()
    // (f) untracked external GPUTextureView
    expect(computeBackdropCacheKey({ ...base, items: [makeItem(asGpu<GPUTextureView>({}), unlit)] })).toBeNull()
    // (g) scroll band active
    expect(computeBackdropCacheKey({ ...base, band: { left: 0, top: 0, right: 800, bottom: 300 }, items: [good] })).toBeNull()

    tex.dispose()
    unlit.dispose()
  })

  it('scopes blur scissor rects to the visible scroll band and skips blur passes when disjoint', async () => {
    const { device, encoder, scissors, stub } = makeBlurHarness()
    const engine = await createBackdropBlur(device, 'bgra8unorm', asGpu<GPUBindGroupLayout>({}), asGpu<GPUSampler>({}))
    const sourceTex = asGpu<GPUTexture>({ createView: () => asGpu<GPUTextureView>({}) })
    const glass = makeItem(asGpu<GPUTextureView>({}), makeMaterial({ needsBackdrop: true }), 0, 0)

    // Disjoint band above the centered glass (glass spans ~[320..480] x [240..360] on 800x600)
    stub.resetOps()
    engine.encode(encoder, sourceTex, 800, 600, [glass], [], [0], 1, false, { left: 0, top: 0, right: 800, bottom: 100 }, 800, stubBind, oneSlice)
    engine.settle(true)
    expect(stub.ops.renderPasses).toBe(0)

    // Partial band covering only top half of the glass
    scissors.length = 0
    stub.resetOps()
    engine.encode(encoder, sourceTex, 800, 600, [glass], [], [0], 1, false, { left: 0, top: 200, right: 800, bottom: 290 }, 800, stubBind, oneSlice)
    engine.settle(true)
    expect(stub.ops.renderPasses).toBeGreaterThanOrEqual(2)
    const [sx, sy, sw, sh] = scissors[0]!
    expect(sx).toBeGreaterThan(200)
    expect(sy + sh).toBeLessThan(380)
    expect(sw).toBeLessThan(400)

    // Camera-crossing tilted 200x200 glass rotated 85 deg Y at cameraZ - 50 must NOT skip blur (#3)
    const crossingMvp = mat4Identity()
    const c = Math.cos((85 * Math.PI) / 180)
    const s = Math.sin((85 * Math.PI) / 180)
    crossingMvp[0] = c
    crossingMvp[2] = -s
    crossingMvp[8] = s
    crossingMvp[10] = c
    crossingMvp[14] = -50
    // Perspective-like row 3: w = -z + 50 => corners at z = +/-100 give w = -50 (behind camera) and w = +150
    crossingMvp[3] = -s
    crossingMvp[11] = -c
    crossingMvp[15] = 50
    const crossingGlass = makeItem(asGpu<GPUTextureView>({}), makeMaterial({ needsBackdrop: true }), 0, 0, {
      geometry: makeGeometry({ minX: -100, minY: -100, minZ: 0, maxX: 100, maxY: 100, maxZ: 0 }),
      mvp: crossingMvp,
    })
    stub.resetOps()
    engine.encode(encoder, sourceTex, 800, 600, [crossingGlass], [], [0], 1, false, { left: 0, top: 0, right: 800, bottom: 600 }, 800, stubBind, oneSlice)
    engine.settle(true)
    expect(stub.ops.renderPasses).toBeGreaterThanOrEqual(2)

    engine.dispose()
  })

  it('compiles compatible pipelines beside a turned 4x MSAA card and invalidates cache on flat-to-solid transition', async () => {
    class FakeGpuCanvasContext {
      configure = vi.fn()
      getCurrentTexture = () =>
        asGpu<GPUTexture>({ width: 320, height: 240, createView: () => asGpu<GPUTextureView>({}) })
    }
    const pipelineDescs: GPURenderPipelineDescriptor[] = []
    let renderPasses = 0
    const device = asGpu<GPUDevice>({
      limits: asGpu<GPUSupportedLimits>({ minUniformBufferOffsetAlignment: 256 }),
      addEventListener: () => {},
      lost: new Promise<GPUDeviceLostInfo>(() => {}),
      pushErrorScope: () => {},
      popErrorScope: async () => null,
      createBindGroupLayout: () => asGpu<GPUBindGroupLayout>({}),
      createBindGroup: () => asGpu<GPUBindGroup>({}),
      createSampler: () => asGpu<GPUSampler>({}),
      createTexture: () => asGpu<GPUTexture>({ width: 320, height: 240, createView: () => asGpu<GPUTextureView>({}), destroy: () => {} }),
      createBuffer: ({ size }: GPUBufferDescriptor) => asGpu<GPUBuffer>({ size, destroy: () => {} }),
      createShaderModule: () => asGpu<GPUShaderModule>({}),
      createPipelineLayout: () => asGpu<GPUPipelineLayout>({}),
      createRenderPipelineAsync: async (desc: GPURenderPipelineDescriptor) => {
        pipelineDescs.push(desc)
        return asGpu<GPURenderPipeline>({})
      },
      createCommandEncoder: () =>
        asGpu<GPUCommandEncoder>({
          beginRenderPass: () => {
            renderPasses += 1
            return asGpu<GPURenderPassEncoder>({
              setPipeline: () => {},
              setBindGroup: () => {},
              setIndexBuffer: () => {},
              setVertexBuffer: () => {},
              setViewport: () => {},
              setScissorRect: () => {},
              draw: () => {},
              drawIndexed: () => {},
              end: () => {},
            })
          },
          finish: () => asGpu<GPUCommandBuffer>({}),
        }),
      queue: asGpu<GPUQueue>({
        writeBuffer: () => {},
        copyExternalImageToTexture: () => {},
        submit: () => {},
        onSubmittedWorkDone: async () => {},
      }),
      destroy: () => {},
    })
    const adapter = asGpu<GPUAdapter>({
      info: asGpu<GPUAdapterInfo>({ isFallbackAdapter: false }),
      features: asGpu<GPUSupportedFeatures>({ has: () => false }),
      limits: asGpu<GPUSupportedLimits>({ maxTextureDimension2D: 8192 }),
      requestDevice: async () => device,
    })
    vi.stubGlobal('GPUCanvasContext', FakeGpuCanvasContext)
    vi.stubGlobal('navigator', {
      gpu: { requestAdapter: async () => adapter, getPreferredCanvasFormat: () => 'bgra8unorm' as const },
    })
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 240
    vi.spyOn(canvas, 'getContext').mockImplementation(() => asGpu<RenderingContext>(new FakeGpuCanvasContext()))

    const renderer = await createGpuRenderer(canvas)
    await renderer.prepareBackdropBlur()
    const unlit = createManifestMaterial(renderer, unlitSurfaceManifest)
    await unlit.ready
    const tex = createGpuSurfaceTexture(renderer)
    tex.syncUpload(makeSource(), makePaint(1), false)
    const turnedMvp = mat4Identity()
    // 15-degree Z rotation so drawsTurned() returns true and triggers solid (4x MSAA) frames (#14).
    const c = Math.cos(Math.PI / 12)
    const s = Math.sin(Math.PI / 12)
    turnedMvp[0] = c
    turnedMvp[1] = s
    turnedMvp[4] = -s
    turnedMvp[5] = c
    const turnedBg = makeItem(tex.view('rgba8unorm'), unlit, 0, 0, { canTurn: true, mvp: turnedMvp })
    const glassMat = createManifestMaterial(renderer, { ...unlitSurfaceManifest, needsBackdrop: true })
    await glassMat.ready
    const glass = makeItem(tex.view('rgba8unorm'), glassMat, 0, 0)
    const frameCtx: GpuFrameContext = { viewportW: 320, viewportH: 240, tail: createFrameTail() }

    // Flat frame populates cache (pass 1 + blur passes + pass 2)
    renderPasses = 0
    renderer.render([turnedBg, glass], frameCtx, () => {})
    const flatPasses = renderPasses
    expect(flatPasses).toBeGreaterThanOrEqual(4)

    // Repeat flat frame hits backdrop cache (pass 1 + pass 2 only)
    renderPasses = 0
    renderer.render([turnedBg, glass], frameCtx, () => {})
    expect(renderPasses).toBe(2)

    // Nested render inside onBeforeSubmit must throw without corrupting the cache (#6).
    const stopHook = renderer.onBeforeSubmit(() => {
      expect(() => renderer.render([turnedBg, glass], frameCtx, () => {})).toThrow('Nested GpuRenderer.render() is not supported')
    })
    renderPasses = 0
    renderer.render([turnedBg, glass], frameCtx, () => {})
    stopHook()
    expect(renderPasses).toBe(2)

    // Preparing solid frames beside the compiled unlit + glass pipelines transitions cleanly to 4x MSAA.
    await renderer.prepareSolidFrames(true)
    expect(pipelineDescs.length).toBeGreaterThanOrEqual(2)

    // First solid frame misses cache (flat -> solid); second solid frame hits cache (#14).
    renderPasses = 0
    renderer.render([turnedBg, glass], frameCtx, () => {})
    expect(renderPasses).toBeGreaterThanOrEqual(4)
    renderPasses = 0
    renderer.render([turnedBg, glass], frameCtx, () => {})
    expect(renderPasses).toBe(2)

    expect(
      computeBackdropCacheKey({ width: 320, height: 240, dpr: 1, isSolid: false, band: null, items: [turnedBg], baseIndices: [0], bind: stubBind, slices: oneSlice }),
    ).not.toBe(
      computeBackdropCacheKey({ width: 320, height: 240, dpr: 1, isSolid: true, band: null, items: [turnedBg], baseIndices: [0], bind: stubBind, slices: oneSlice }),
    )

    tex.dispose()
    glassMat.dispose()
    unlit.dispose()
    renderer.dispose()
  })
})
