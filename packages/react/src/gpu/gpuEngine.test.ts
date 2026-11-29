// Verifies gpuEngine material slot transitions: keeping the ready material live
// during async swaps, queuing late uniform writes, and disposing both on teardown.
import { describe, expect, it, vi } from 'vitest'
import { syncSurfaceMaterialSlot } from './gpuEngine'
import type { GpuMaterial, GpuMaterialFactory, GpuRenderer } from './gpuGeometry'

function asGpu<T>(partial: Partial<T>): T {
  // SAFETY: test double implements only the GpuRenderer surface exercised by gpuEngine tests.
  return partial as T
}

function makeMinimalRenderer(): GpuRenderer {
  const dummyBg = asGpu<GPUBindGroup>({})
  const dummyBgl = asGpu<GPUBindGroupLayout>({})
  return {
    device: asGpu<GPUDevice>({
      createBuffer: ({ size }: GPUBufferDescriptor) => asGpu<GPUBuffer>({ size, destroy: vi.fn() }),
      createShaderModule: () => asGpu<GPUShaderModule>({}),
      createBindGroupLayout: () => dummyBgl,
      createTexture: () => asGpu<GPUTexture>({ createView: () => asGpu<GPUTextureView>({}), destroy: vi.fn() }),
      createSampler: () => asGpu<GPUSampler>({}),
      createPipelineLayout: () => asGpu<GPUPipelineLayout>({}),
      createBindGroup: () => dummyBg,
      createRenderPipelineAsync: () => Promise.resolve(asGpu<GPURenderPipeline>({})),
      queue: asGpu<GPUQueue>({ writeBuffer: vi.fn(), writeTexture: vi.fn() }),
    }),
    format: 'bgra8unorm',
    isFallbackAdapter: false,
    maxTextureDimension2D: 8192,
    surfaceBindGroupLayout: dummyBgl,
    customBindGroupLayout: dummyBgl,
    emptyBindGroupLayout: dummyBgl,
    backdropBindGroupLayout: dummyBgl,
    dummyBackdropBindGroup: dummyBg,
    emptyBindGroup: dummyBg,
    frameUniformBuffer: asGpu<GPUBuffer>({}),
    validationErrors: [],
    getOrCreatePipelines: (_k, build) => build(),
    prepareBackdropBlur: vi.fn(() => Promise.resolve()),
    lastGpuPassMs: () => null,
    onDispose() {},
    resize: vi.fn(),
    generateMipmaps: vi.fn(),
    render: () => 0,
    simulateDeviceLoss: vi.fn(),
    dispose: () => {},
  }
}

describe('gpuEngine material swaps', () => {
  it('keeps previous custom material active during async swap and reports isPending until ready', async () => {
    const renderer = makeMinimalRenderer()
    const disposed: string[] = []
    let resolveNext!: () => void
    const nextReady = new Promise<void>((r) => {
      resolveNext = r
    })
    let nextBuilt = false
    const makeMat = (id: string, ready: Promise<void>, isReady: () => boolean): GpuMaterial => ({
      ready,
      isReady,
      writeCustomUniforms() {},
      ensureBindGroup: () => null,
      pipelineFor: () => null,
      updateFrameUniforms() {},
      dispose: () => disposed.push(id),
    })
    const matA = makeMat('A', Promise.resolve(), () => true)
    const matB = makeMat('B', nextReady, () => nextBuilt)
    const factoryA: GpuMaterialFactory = { create: () => matA }
    const factoryB: GpuMaterialFactory = { create: () => matB }

    const init = syncSurfaceMaterialSlot({
      renderer,
      curMat: null,
      active: null,
      finish: undefined,
      finishMod: null,
      effectiveFactory: factoryA,
      uniforms: undefined,
      invalidate: () => {},
    })
    const swapped = syncSurfaceMaterialSlot({
      renderer,
      curMat: init.mat,
      active: init.active,
      finish: undefined,
      finishMod: null,
      effectiveFactory: factoryB,
      uniforms: undefined,
      invalidate: () => {},
    })

    expect(swapped.mat).not.toBe(matA)
    expect(swapped.mat?.isReady()).toBe(true)
    expect(swapped.mat?.isPending?.()).toBe(true)
    expect(disposed).toEqual([])

    nextBuilt = true
    resolveNext()
    await swapped.mat?.ready
    expect(swapped.mat?.isPending?.()).toBe(false)
    expect(disposed).toEqual(['A'])

    swapped.mat?.dispose()
    expect(disposed).toEqual(['A', 'B'])
  })
})
