import { describe, expect, it, vi } from 'vitest'
import { createBackdropBlur } from './backdropBlur'
import type { GpuDrawItem } from './gpuDrawTypes'
import { asGpu } from './gpuTestDoubles'
import { mat4Identity } from './math'

function makeItem(x: number, y: number): GpuDrawItem {
  const mvp = mat4Identity()
  mvp[12] = x
  mvp[13] = y
  return asGpu<GpuDrawItem>({
    mvp,
    material: asGpu<GpuDrawItem['material']>({}),
    geometry: asGpu<GpuDrawItem['geometry']>({
      deformed: false,
      bounds: { minX: -0.2, minY: -0.2, minZ: 0, maxX: 0.2, maxY: 0.2, maxZ: 0 },
    }),
  })
}

function makeStubDevice() {
  const writeBuffer = vi.fn()
  const createBindGroup = vi.fn(() => asGpu<GPUBindGroup>({}))
  const device = asGpu<GPUDevice>({
    createBindGroupLayout: vi.fn(() => asGpu<GPUBindGroupLayout>({})),
    createShaderModule: vi.fn(() => asGpu<GPUShaderModule>({})),
    createPipelineLayout: vi.fn(() => asGpu<GPUPipelineLayout>({})),
    createRenderPipelineAsync: vi.fn(async () => asGpu<GPURenderPipeline>({})),
    createSampler: vi.fn(() => asGpu<GPUSampler>({})),
    createBuffer: vi.fn(() => asGpu<GPUBuffer>({ destroy: vi.fn() })),
    createTexture: vi.fn(() => asGpu<GPUTexture>({ createView: vi.fn(() => asGpu<GPUTextureView>({})), destroy: vi.fn() })),
    createBindGroup,
    queue: asGpu<GPUQueue>({ writeBuffer }),
  })
  const encoder = asGpu<GPUCommandEncoder>({
    beginRenderPass: vi.fn(() => asGpu<GPURenderPassEncoder>({
      setPipeline: vi.fn(),
      setScissorRect: vi.fn(),
      setBindGroup: vi.fn(),
      draw: vi.fn(),
      end: vi.fn(),
    })),
  })
  return { device, encoder, writeBuffer, createBindGroup }
}

describe('createBackdropBlur', () => {
  it('reuses the source view and bind group for the same texture and skips redundant cropUv writes', async () => {
    const { device, encoder, writeBuffer, createBindGroup } = makeStubDevice()
    const engine = await createBackdropBlur(
      device,
      'bgra8unorm',
      asGpu<GPUBindGroupLayout>({}),
      asGpu<GPUSampler>({}),
    )
    const sourceA = asGpu<GPUTexture>({ createView: vi.fn(() => asGpu<GPUTextureView>({})) })
    const sourceB = asGpu<GPUTexture>({ createView: vi.fn(() => asGpu<GPUTextureView>({})) })
    const steady = [makeItem(0, 0)]
    const moved = [makeItem(0.5, 0.25)]

    const bind = () => null
    const slices = { count: 1, of: new Map<number, number>() }
    engine.encode(encoder, sourceA, 400, 600, steady, [], [0], 2, false, null, 400, bind, slices)
    const bgAfterFirst = createBindGroup.mock.calls.length
    expect(sourceA.createView).toHaveBeenCalledTimes(1)
    expect(writeBuffer).toHaveBeenCalledTimes(1)

    engine.encode(encoder, sourceA, 400, 600, steady, [], [0], 2, false, null, 400, bind, slices)
    expect(sourceA.createView).toHaveBeenCalledTimes(1)
    expect(createBindGroup).toHaveBeenCalledTimes(bgAfterFirst)
    expect(writeBuffer).toHaveBeenCalledTimes(1)

    engine.encode(encoder, sourceA, 400, 600, moved, [], [0], 2, false, null, 400, bind, slices)
    expect(sourceA.createView).toHaveBeenCalledTimes(1)
    expect(createBindGroup).toHaveBeenCalledTimes(bgAfterFirst)
    expect(writeBuffer).toHaveBeenCalledTimes(2)

    engine.encode(encoder, sourceB, 400, 600, moved, [], [0], 2, false, null, 400, bind, slices)
    expect(sourceB.createView).toHaveBeenCalledTimes(1)
    expect(createBindGroup).toHaveBeenCalledTimes(bgAfterFirst + 1)
    expect(writeBuffer).toHaveBeenCalledTimes(2)

    engine.dispose()
  })
})
