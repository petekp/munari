// @vitest-environment happy-dom
//
// Lazy mipmap pipeline compilation, view/bind-group caching, and same-frame
// mip pass batching in `createGpuRenderer`.

import type { DomPaintReceipt, DomTextureSource } from '@munari/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GpuDrawItem, GpuMaterial } from './gpuDrawTypes'
import { beginGpuFrame, endGpuFrame, retireGpuResource } from './gpuRetire'
import { isTextureMipsPending } from './surfaceTextureViews'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { createFrameTail, createGpuRenderer, createGpuSurfaceTexture, resolveFrameContext } from './webgpu'
import { drawBindings } from './webgpuDraws'

async function makeRealRenderer(redraw: () => void) {
  const stub = stubRenderer()
  const { device } = stub.renderer
  Object.assign(device, {
    lost: new Promise<GPUDeviceLostInfo>(() => {}),
    addEventListener() {},
    pushErrorScope() {},
    popErrorScope: async () => null,
    destroy() {},
  })
  device.queue.onSubmittedWorkDone = async () => {}

  class FakeGpuCanvasContext {
    configure() {}
    getCurrentTexture() {
      return device.createTexture({ size: [64, 64], format: 'bgra8unorm', usage: 0 })
    }
  }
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
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => asGpu<RenderingContext>(new FakeGpuCanvasContext()))

  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const renderer = await createGpuRenderer(canvas, undefined, adapter, redraw)
  return { stub, renderer }
}

const emptyViewport = {
  left: 0,
  top: 0,
  width: 64,
  height: 64,
  shown: { left: 0, top: 0, right: 64, bottom: 64 },
  dpr: 1,
  fov: 45,
  cameraX: 0,
  cameraY: 0,
  cameraZ: 100,
  proj: new Float32Array(16),
  view: new Float32Array(16),
  viewProj: new Float32Array(16),
  invViewProj: new Float32Array(16),
}

describe('webgpu lazy, cached, and batched mipmaps', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('defers mipmap pipeline creation until the first generateMipmaps call and wakes redraw', async () => {
    const redraw = vi.fn()
    const { stub, renderer } = await makeRealRenderer(redraw)
    expect(stub.ops.pipelineCreations).toBe(0)

    const tex = renderer.device.createTexture({ size: [64, 64], format: 'rgba8unorm-srgb', usage: 0 })
    renderer.generateMipmaps(tex, 4)
    await vi.waitFor(() => expect(stub.ops.pipelineCreations).toBe(1))
    await vi.waitFor(() => expect(redraw).toHaveBeenCalledTimes(1))

    // First render drains the queued mip chain together with the frame pass.
    stub.resetOps()
    const ctx = resolveFrameContext(emptyViewport, 'studio', 0, 16, createFrameTail())
    renderer.render([], ctx, () => {})
    expect(stub.ops.submits).toBe(1)
    expect(stub.ops.renderPasses).toBe(4) // 3 mip passes + 1 base pass
    expect(stub.ops.bindGroupCreations).toBe(3)

    // Subsequent mip generation on the same texture reuses cached views & bind groups.
    stub.resetOps()
    renderer.generateMipmaps(tex, 4)
    expect(stub.ops.bindGroupCreations).toBe(0)
    expect(stub.ops.renderPasses).toBe(3)
    expect(stub.ops.submits).toBe(1)

    // Two mip calls inside an open GPU frame batch into the frame's single submit.
    const tex2 = renderer.device.createTexture({ size: [32, 32], format: 'rgba8unorm-srgb', usage: 0 })
    stub.resetOps()
    beginGpuFrame(renderer.device)
    renderer.generateMipmaps(tex, 4)
    renderer.generateMipmaps(tex2, 3)
    expect(stub.ops.submits).toBe(0)
    renderer.render([], ctx, () => {})
    endGpuFrame(renderer.device)
    expect(stub.ops.submits).toBe(1)
    expect(stub.ops.renderPasses).toBe(6) // 3 + 2 mip passes + 1 base pass

    renderer.dispose()
  })

  it('marks mips pending until compiled, cancels retired textures, and keeps pending mips on aborted render', async () => {
    const redraw = vi.fn()
    const { stub, renderer } = await makeRealRenderer(redraw)
    const ctx = resolveFrameContext(emptyViewport, 'studio', 0, 16, createFrameTail())

    // 1. Pending flag stays true while mip pipeline is compiling (gpuGeometry exposes mip 0 only).
    const tex = renderer.device.createTexture({ size: [64, 64], format: 'rgba8unorm-srgb', usage: 0 })
    const retired = renderer.device.createTexture({ size: [64, 64], format: 'rgba8unorm-srgb', usage: 0 })
    renderer.generateMipmaps(tex, 4)
    renderer.generateMipmaps(retired, 4)
    expect(isTextureMipsPending(tex)).toBe(true)
    expect(isTextureMipsPending(retired)).toBe(true)

    // 2. Retiring a queued texture cancels it before the next render submits.
    retireGpuResource(renderer.device, retired)
    expect(isTextureMipsPending(retired)).toBe(false)
    await vi.waitFor(() => expect(stub.ops.pipelineCreations).toBe(1))
    await vi.waitFor(() => expect(redraw).toHaveBeenCalledTimes(1))

    // 3. A render that throws before submit must preserve pendingMips for the next render.
    const origSubmit = renderer.device.queue.submit
    renderer.device.queue.submit = () => { throw new Error('submit boom') }
    stub.resetOps()
    expect(() => renderer.render([], ctx, () => {})).toThrow('submit boom')
    expect(isTextureMipsPending(tex)).toBe(true)

    renderer.device.queue.submit = origSubmit
    stub.resetOps()
    renderer.render([], ctx, () => {})
    expect(stub.ops.submits).toBe(1)
    expect(stub.ops.renderPasses).toBe(4) // only live tex (3 passes) + base pass; retired skipped
    expect(isTextureMipsPending(tex)).toBe(false)
    renderer.dispose()
  })

  it('resolves a pending texture to its full mip-chain view on the same frame its mips flush', async () => {
    const redraw = vi.fn()
    const { stub, renderer } = await makeRealRenderer(redraw)
    const ctx = resolveFrameContext(emptyViewport, 'studio', 0, 16, createFrameTail())
    const canvas = document.createElement('canvas')
    canvas.width = 64
    canvas.height = 64
    const source = asGpu<DomTextureSource>({
      canvas,
      paintPlacement: () => ({ origin: [0, 0], footprint: [1, 1], pitch: [1, 1] }),
    })
    const paint: DomPaintReceipt = {
      frame: { sourceId: 1, generation: 1 },
      paintedSize: [64, 64],
      anchors: { status: 'measured', boxes: {} },
      storeSize: [64, 64],
      boxStore: [64, 64],
      changesDuringPaint: 0,
      read: 1,
      readAt: 1,
    }
    const tex = createGpuSurfaceTexture(renderer)
    const boundViews: GPUTextureView[] = []
    const mat: GpuMaterial = {
      ready: Promise.resolve(),
      isReady: () => true,
      writeCustomUniforms: () => {},
      ensureBindGroup: (view) => {
        boundViews.push(view)
        return asGpu<GPUBindGroup>({})
      },
      pipelineFor: () => asGpu<GPURenderPipeline>({}),
      updateFrameUniforms: () => {},
      dispose: () => {},
    }

    // Warm the mip pipeline on first upload.
    tex.syncUpload(source, paint, true)
    await vi.waitFor(() => expect(stub.ops.pipelineCreations).toBe(1))
    renderer.render([], ctx, () => {})

    // Second upload inside an open GPU frame queues mips; stale `view` is mip 0, `resolveView()` sees full chain after flushInto.
    beginGpuFrame(renderer.device)
    tex.syncUpload(source, { ...paint, frame: { sourceId: 1, generation: 2 }, read: 2 }, true)
    const staleMip0View = tex.view('rgba8unorm')!
    const item: GpuDrawItem = {
      geometry: asGpu<GpuDrawItem['geometry']>({
        bounds: { minX: -10, minY: -10, minZ: 0, maxX: 10, maxY: 10, maxZ: 0 },
        indexCount: 6,
        boxIndices: { first: 0, count: 6 },
        deformed: false,
        positionsVersion: 1,
        posBuffer: asGpu<GPUBuffer>({}),
        uvBuffer: asGpu<GPUBuffer>({}),
        indexBuffer: asGpu<GPUBuffer>({}),
        extraBuffers: new Map(),
      }),
      material: mat,
      view: staleMip0View,
      resolveView: () => tex.view('rgba8unorm'),
      sampler: tex.sampler,
      modelWorld: new Float32Array(16),
      mvp: new Float32Array(16),
      size: [64, 64],
      radii: [0, 0, 0, 0],
      colorWrite: true,
    }
    renderer.render([item], ctx, () => {})
    endGpuFrame(renderer.device)
    const fullView = tex.view('rgba8unorm')!
    expect(fullView).not.toBe(staleMip0View)
    expect(boundViews[0]).toBe(fullView)
    expect(drawBindings(item)?.bg).toBeDefined()
    // Ensure a nested render from onPassComplete cannot clear sampling receipts or samplesPending (#6).
    let nestedMessage = ''
    const sampleItem: GpuDrawItem = {
      ...item,
      onPassComplete: () => {
        try {
          renderer.render([item], ctx, () => {})
        } catch (err) {
          if (err instanceof Error) nestedMessage = err.message
        }
      },
    }
    renderer.render([sampleItem], ctx, () => {})
    expect(nestedMessage).toBe('Nested GpuRenderer.render() is not supported')
    tex.dispose()
    renderer.dispose()
  })
})
