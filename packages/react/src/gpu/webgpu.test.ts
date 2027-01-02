// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFrameTail, createGpuRenderer } from './webgpu'
import { asGpu } from './gpuTestDoubles'
import type { GpuDrawItem } from './gpuDrawTypes'
import type { GpuFrameContext } from './gpuGeometry'

function makeHarness(options?: { failCommandEncoder?: boolean }) {
  class FakeGpuCanvasContext {
    configure = vi.fn()
    getCurrentTexture = vi.fn(() =>
      asGpu<GPUTexture>({
        width: 320,
        height: 240,
        createView: () => asGpu<GPUTextureView>({}),
      }),
    )
  }

  let scopeDepth = 0
  const pushErrorScope = vi.fn(() => {
    scopeDepth += 1
  })
  const popErrorScope = vi.fn(async () => {
    scopeDepth -= 1
    return null
  })
  const createCommandEncoder = vi.fn(() => {
    if (options?.failCommandEncoder) throw new Error('encoder boom')
    return asGpu<GPUCommandEncoder>({
      beginRenderPass: () =>
        asGpu<GPURenderPassEncoder>({
          setPipeline() {},
          setBindGroup() {},
          setIndexBuffer() {},
          setVertexBuffer() {},
          setViewport() {},
          setScissorRect() {},
          draw() {},
          drawIndexed() {},
          end() {},
        }),
      finish: () => asGpu<GPUCommandBuffer>({}),
    })
  })

  const device = asGpu<GPUDevice>({
    limits: asGpu<GPUSupportedLimits>({ minUniformBufferOffsetAlignment: 256 }),
    addEventListener: vi.fn(),
    lost: new Promise<GPUDeviceLostInfo>(() => {}),
    pushErrorScope,
    popErrorScope,
    createBindGroupLayout: () => asGpu<GPUBindGroupLayout>({}),
    createBindGroup: () => asGpu<GPUBindGroup>({}),
    createSampler: () => asGpu<GPUSampler>({}),
    createTexture: () =>
      asGpu<GPUTexture>({ width: 1, height: 1, createView: () => asGpu<GPUTextureView>({}), destroy: vi.fn() }),
    createBuffer: ({ size }: GPUBufferDescriptor) => asGpu<GPUBuffer>({ size, destroy: vi.fn() }),
    createShaderModule: () => asGpu<GPUShaderModule>({}),
    createPipelineLayout: () => asGpu<GPUPipelineLayout>({}),
    createRenderPipelineAsync: async () => asGpu<GPURenderPipeline>({}),
    createCommandEncoder,
    queue: asGpu<GPUQueue>({ writeBuffer: vi.fn(), submit: vi.fn(), onSubmittedWorkDone: async () => {} }),
    destroy: vi.fn(),
  })

  const adapter = asGpu<GPUAdapter>({
    info: asGpu<GPUAdapterInfo>({ isFallbackAdapter: false }),
    features: asGpu<GPUSupportedFeatures>({ has: () => false }),
    limits: asGpu<GPUSupportedLimits>({ maxTextureDimension2D: 8192 }),
    requestDevice: async () => device,
  })

  vi.stubGlobal('GPUCanvasContext', FakeGpuCanvasContext)
  vi.stubGlobal('navigator', {
    gpu: {
      requestAdapter: async () => adapter,
      getPreferredCanvasFormat: () => 'bgra8unorm' as const,
    },
  })
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 240
  vi.spyOn(canvas, 'getContext').mockImplementation(() => asGpu<RenderingContext>(new FakeGpuCanvasContext()))

  return {
    canvas,
    device,
    pushErrorScope,
    popErrorScope,
    getScopeDepth: () => scopeDepth,
  }
}

function makeDrawItem(
  onPassComplete: GpuDrawItem['onPassComplete'],
  onBind?: () => void,
): GpuDrawItem {
  const identity = new Float32Array(16)
  identity[0] = 1
  identity[5] = 1
  identity[10] = 1
  identity[15] = 1
  const view = asGpu<GPUTextureView>({})
  const sampler = asGpu<GPUSampler>({})
  const pipe = asGpu<GPURenderPipeline>({})
  const bg = asGpu<GPUBindGroup>({})
  return {
    owner: 'card',
    view,
    sampler,
    colorWrite: true,
    size: [100, 100],
    radii: [0, 0, 0, 0],
    mvp: identity,
    modelWorld: identity,
    geometry: asGpu<GpuDrawItem['geometry']>({
      posBuffer: asGpu<GPUBuffer>({}),
      uvBuffer: asGpu<GPUBuffer>({}),
      indexBuffer: asGpu<GPUBuffer>({}),
      indexCount: 6,
      boxIndices: { first: 0, count: 6 },
    }),
    material: {
      ready: Promise.resolve(),
      isReady: () => true,
      needsBackdrop: false,
      writeCustomUniforms: () => {},
      ensureBindGroup: () => {
        onBind?.()
        return bg
      },
      pipelineFor: () => pipe,
      updateFrameUniforms: () => {},
      dispose: () => {},
    },
    onPassComplete,
  }
}

function makeFrameCtx(): GpuFrameContext {
  return {
    viewportW: 320,
    viewportH: 240,
    tail: createFrameTail(),
  }
}

describe('createGpuRenderer recovery invariants', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('pops the dev error scope when generateMipmaps throws', async () => {
    const { canvas, pushErrorScope, popErrorScope, getScopeDepth } = makeHarness({ failCommandEncoder: true })
    let onReady!: () => void
    const ready = new Promise<void>((resolve) => { onReady = resolve })
    const renderer = await createGpuRenderer(canvas, undefined, undefined, onReady)
    const tex = asGpu<GPUTexture>({ createView: () => asGpu<GPUTextureView>({}) })

    // First call lazily compiles the mipmap pipeline; second call executes synchronously.
    renderer.generateMipmaps(tex, 4)
    await ready
    expect(() => renderer.generateMipmaps(tex, 4)).toThrow('encoder boom')
    expect(pushErrorScope).toHaveBeenCalledTimes(1)
    expect(popErrorScope).toHaveBeenCalledTimes(1)
    expect(getScopeDepth()).toBe(0)
  })

  it('runs sibling receipts and clears sampling listeners when onPassComplete throws', async () => {
    const { canvas } = makeHarness()
    const renderer = await createGpuRenderer(canvas)
    const boom = new Error('receipt boom')
    const reportError = vi.fn()
    vi.stubGlobal('reportError', reportError)

    const ran: string[] = []
    const item1 = makeDrawItem(
      () => {
        ran.push('item1')
        throw boom
      },
      () => {
        renderer.onSamplingDrawComplete(() => ran.push('sampling1'))
      },
    )
    const item2 = makeDrawItem(() => {
      ran.push('item2')
    })

    const count = renderer.render([item1, item2], makeFrameCtx(), () => ran.push('submitted'))
    await Promise.resolve()

    expect(count).toBe(2)
    expect(ran).toEqual(['submitted', 'item1', 'sampling1', 'item2'])
    expect(reportError).toHaveBeenCalledWith(boom)

    // Subsequent render without registering sampling listener must not replay sampling1.
    ran.length = 0
    const item1Plain = makeDrawItem(() => ran.push('item1-next'))
    renderer.render([item1Plain], makeFrameCtx(), () => {})
    expect(ran).toEqual(['item1-next'])
  })

  it('keeps disposing remaining hooks and destroys the device once when a dispose hook throws', async () => {
    const { canvas, device } = makeHarness()
    const renderer = await createGpuRenderer(canvas)
    const boom = new Error('dispose boom')
    const reportError = vi.fn()
    vi.stubGlobal('reportError', reportError)

    const ran: string[] = []
    renderer.onDispose(() => ran.push('hook-first'))
    renderer.onDispose(() => {
      ran.push('hook-throw')
      throw boom
    })

    renderer.dispose()
    renderer.dispose()
    await Promise.resolve()

    expect(ran).toEqual(['hook-throw', 'hook-first'])
    expect(device.destroy).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(boom)

    const lateBoom = new Error('late dispose boom')
    renderer.onDispose(() => {
      throw lateBoom
    })
    await Promise.resolve()
    expect(reportError).toHaveBeenCalledWith(lateBoom)
  })

  it('runs onBeforeSubmit hooks before queue.submit and isolates throws', async () => {
    const { canvas, device } = makeHarness()
    let onReady!: () => void
    const ready = new Promise<void>((resolve) => { onReady = resolve })
    const renderer = await createGpuRenderer(canvas, undefined, undefined, onReady)
    const boom = new Error('beforeSubmit boom')
    const reportError = vi.fn()
    vi.stubGlobal('reportError', reportError)
    const ran: string[] = []
    vi.spyOn(device.queue, 'submit').mockImplementation(() => {
      ran.push('submit')
    })
    renderer.onBeforeSubmit(() => {
      ran.push('throw')
      throw boom
    })
    renderer.onBeforeSubmit(() => ran.push('second'))
    const tex = asGpu<GPUTexture>({ createView: () => asGpu<GPUTextureView>({}) })
    renderer.generateMipmaps(tex, 3)
    await ready
    renderer.generateMipmaps(tex, 3)
    expect(ran).toEqual(['submit'])
    ran.length = 0
    renderer.render([], makeFrameCtx(), () => ran.push('submitted'))
    await Promise.resolve()
    expect(ran).toEqual(['throw', 'second', 'submit', 'submitted'])
    expect(reportError).toHaveBeenCalledWith(boom)
  })
})

describe('the redraw when the code for turned cards arrives', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const redrawsAfterLoad = async (angles: readonly number[]) => {
    const { canvas } = makeHarness()
    const redraw = vi.fn()
    const renderer = await createGpuRenderer(canvas, undefined, undefined, redraw)
    for (const angle of angles) {
      const card = makeDrawItem(undefined)
      const turned = new Float32Array(card.mvp)
      turned[0] = Math.cos(angle)
      turned[1] = Math.sin(angle)
      turned[4] = -Math.sin(angle)
      turned[5] = Math.cos(angle)
      const geometry = { ...card.geometry, bounds: { minX: -0.5, minY: -0.5, minZ: 0, maxX: 0.5, maxY: 0.5, maxZ: 0 } }
      renderer.render([{ ...card, geometry, canTurn: true, mvp: turned }], makeFrameCtx(), () => {})
    }
    await renderer.prepareSolidFrames(false)
    const redraws = redraw.mock.calls.length
    renderer.dispose()
    return redraws
  }

  it('asks for a frame when the last one showed a turned card', async () => {
    expect(await redrawsAfterLoad([0.1])).toBe(1)
  })

  it('leaves a resting canvas alone when it showed no card, or an upright one', async () => {
    expect(await redrawsAfterLoad([])).toBe(0)
    expect(await redrawsAfterLoad([0])).toBe(0)
  })
})
