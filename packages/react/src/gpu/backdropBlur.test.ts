import { describe, expect, it, vi } from 'vitest'
import { createBackdropBlur } from './backdropBlur'
import { asGpu } from './gpuTestDoubles'

function makeStubDevice() {
  const writeBuffer = vi.fn()
  const createBindGroup = vi.fn(() => asGpu<GPUBindGroup>({}))
  const dispatchWorkgroups = vi.fn()
  const setBindGroup = vi.fn()
  const setPipeline = vi.fn()
  const end = vi.fn()
  const beginComputePass = vi.fn(() => asGpu<GPUComputePassEncoder>({
    setPipeline,
    setBindGroup,
    dispatchWorkgroups,
    end,
  }))
  const device = asGpu<GPUDevice>({
    createBindGroupLayout: vi.fn(() => asGpu<GPUBindGroupLayout>({})),
    createShaderModule: vi.fn(() => asGpu<GPUShaderModule>({})),
    createPipelineLayout: vi.fn(() => asGpu<GPUPipelineLayout>({})),
    createComputePipelineAsync: vi.fn(async () => asGpu<GPUComputePipeline>({})),
    createSampler: vi.fn(() => asGpu<GPUSampler>({})),
    createBuffer: vi.fn(() => asGpu<GPUBuffer>({ destroy: vi.fn() })),
    createTexture: vi.fn(() => asGpu<GPUTexture>({ createView: vi.fn(() => asGpu<GPUTextureView>({})), destroy: vi.fn() })),
    createBindGroup,
    queue: asGpu<GPUQueue>({ writeBuffer }),
  })
  const encoder = asGpu<GPUCommandEncoder>({ beginComputePass })
  return { device, encoder, writeBuffer, createBindGroup, beginComputePass, dispatchWorkgroups, setBindGroup, end }
}

describe('createBackdropBlur', () => {
  it('encodes all mip levels in one compute pass, reuses source bind groups, and skips redundant crop writes', async () => {
    const { device, encoder, writeBuffer, createBindGroup, beginComputePass, dispatchWorkgroups, setBindGroup, end } = makeStubDevice()
    const engine = await createBackdropBlur(
      device,
      asGpu<GPUBindGroupLayout>({}),
      asGpu<GPUSampler>({}),
    )
    const sourceA = asGpu<GPUTexture>({ createView: vi.fn(() => asGpu<GPUTextureView>({})) })
    const sourceB = asGpu<GPUTexture>({ createView: vi.fn(() => asGpu<GPUTextureView>({})) })

    engine.encode(encoder, sourceA, 400, 600, 2, null, 400)
    const bgAfterFirst = createBindGroup.mock.calls.length
    expect(sourceA.createView).toHaveBeenCalledTimes(1)
    expect(writeBuffer).toHaveBeenCalledTimes(1)
    expect(beginComputePass).toHaveBeenCalledTimes(1)
    expect(dispatchWorkgroups).toHaveBeenCalledTimes(6)
    expect(setBindGroup).toHaveBeenCalledTimes(6)
    expect(end).toHaveBeenCalledTimes(1)

    engine.encode(encoder, sourceA, 400, 600, 2, null, 400)
    expect(sourceA.createView).toHaveBeenCalledTimes(1)
    expect(createBindGroup).toHaveBeenCalledTimes(bgAfterFirst)
    expect(writeBuffer).toHaveBeenCalledTimes(1)
    expect(beginComputePass).toHaveBeenCalledTimes(2)

    engine.encode(encoder, sourceA, 400, 600, 2, { left: 0, top: 100, right: 400, bottom: 260 }, 400)
    expect(sourceA.createView).toHaveBeenCalledTimes(1)
    expect(createBindGroup).toHaveBeenCalledTimes(bgAfterFirst)
    expect(writeBuffer).toHaveBeenCalledTimes(2)

    engine.encode(encoder, sourceB, 400, 600, 2, { left: 0, top: 100, right: 400, bottom: 260 }, 400)
    expect(sourceB.createView).toHaveBeenCalledTimes(1)
    expect(createBindGroup).toHaveBeenCalledTimes(bgAfterFirst + 1)
    expect(writeBuffer).toHaveBeenCalledTimes(2)

    engine.dispose()
  })

  it('invalidates cached source bind groups when the destination blur texture reallocates', async () => {
    const { device, encoder, createBindGroup } = makeStubDevice()
    const engine = await createBackdropBlur(
      device,
      asGpu<GPUBindGroupLayout>({}),
      asGpu<GPUSampler>({}),
    )
    const sourceA = asGpu<GPUTexture>({ createView: vi.fn(() => asGpu<GPUTextureView>({})) })

    engine.encode(encoder, sourceA, 1000, 600, 2, null, 500)
    expect(sourceA.createView).toHaveBeenCalledTimes(1)

    engine.encode(encoder, sourceA, 1100, 600, 2, null, 550)
    expect(sourceA.createView).toHaveBeenCalledTimes(2)

    const bgsAt1100 = createBindGroup.mock.calls.length
    engine.encode(encoder, sourceA, 1000, 600, 2, null, 500)
    expect(sourceA.createView).toHaveBeenCalledTimes(3)
    expect(createBindGroup.mock.calls.length).toBeGreaterThan(bgsAt1100)

    engine.dispose()
  })
})
