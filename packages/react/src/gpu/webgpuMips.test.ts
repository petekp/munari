// @vitest-environment happy-dom
//
// Lazy mipmap pipeline compilation, view/bind-group caching, and same-frame
// mip pass batching in `createGpuRenderer`.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { beginGpuFrame, endGpuFrame, retireGpuResource } from './gpuRetire'
import { isTextureMipsPending } from './surfaceTextureViews'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { createFrameTail, createGpuRenderer, resolveFrameContext } from './webgpu'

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
})
