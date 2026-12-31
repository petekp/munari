import { describe, expect, it, vi } from 'vitest'
import { createFrameRing, spreadDepth } from './frameUniforms'
import type { GpuFrameContext } from './gpuGeometry'
import { asGpu } from './gpuTestDoubles'
import { mat4FromPositionEulerScale, mat4Identity, mat4Multiply, mat4PerspectiveZeroToOne, type Aabb, type Mat4 } from './math'

const EYE = 724
const BENT: Aabb = { minX: -160, maxX: 160, minY: -120, maxY: 120, minZ: -20, maxZ: 60 }

function cameraOn(z: number): Mat4 {
  const view = mat4Identity()
  view[14] = -EYE
  const world = mat4FromPositionEulerScale(300, -40, z, 0.4, 0.6, 0.1, 1.2, 1.2, 1, mat4Identity())
  return mat4Multiply(mat4PerspectiveZeroToOne(45, 1.5, 1, 5000), mat4Multiply(view, world))
}

const clip = (mvp: Mat4, [x, y, z]: readonly [number, number, number]) =>
  [0, 1, 2, 3].map((row) => (mvp[row] ?? 0) * x + (mvp[row + 4] ?? 0) * y + (mvp[row + 8] ?? 0) * z + (mvp[row + 12] ?? 0))

const vertices = [BENT.minX, 0, BENT.maxX].flatMap((x) =>
  [BENT.minY, 0, BENT.maxY].flatMap((y) => [BENT.minZ, 0, BENT.maxZ].map((z) => [x, y, z] as const)))

describe('spreadDepth', () => {
  it('fills the depth range with a bent card, keeps the order of its vertices, and moves none of them on screen', () => {
    const mvp = cameraOn(0)
    const placed = vertices.map((vertex) => {
      const [x, y, , distance = 0] = clip(mvp, vertex)
      const [spreadX, spreadY, z = 0, w = 1] = clip(spreadDepth(mvp, BENT), vertex)
      expect([spreadX, spreadY, w]).toEqual([x, y, distance])
      return { distance, depth: z / w }
    }).sort((a, b) => a.distance - b.distance)
    const depths = placed.map(({ depth }) => depth)
    expect(depths).toEqual([...depths].sort((a, b) => a - b))
    expect(depths[0]).toBeGreaterThanOrEqual(0)
    expect(depths[0]).toBeLessThan(0.01)
    expect(depths.at(-1)).toBeLessThanOrEqual(1)
    expect(depths.at(-1)).toBeGreaterThan(0.99)
  })

  it('leaves a card that reaches past the camera to the camera, which cuts it', () => {
    const mvp = cameraOn(EYE - 30)
    expect(spreadDepth(mvp, BENT)).toBe(mvp)
  })
})

function stubDevice() {
  const created: { destroy: ReturnType<typeof vi.fn>; size: number }[] = []
  const writeBuffer = vi.fn()
  const device = asGpu<GPUDevice>({
    limits: asGpu<GPUSupportedLimits>({ minUniformBufferOffsetAlignment: 256 }),
    createBuffer: ({ size }: GPUBufferDescriptor) => {
      const buf = { size, destroy: vi.fn() }
      created.push(buf)
      return asGpu<GPUBuffer>(buf)
    },
    queue: asGpu<GPUQueue>({ writeBuffer }),
  })
  return { device, created, writeBuffer }
}

const FRAME_CTX: GpuFrameContext = {
  viewportW: 400,
  viewportH: 600,
  tail: new Float32Array(16),
}

describe('createFrameRing', () => {
  it('flushes multiple written slots in a single writeBuffer call covering the dirty span', () => {
    const { device, writeBuffer } = stubDevice()
    const ring = createFrameRing(device)
    const mvp = mat4Identity()
    const world = mat4Identity()

    ring.write(2, mvp, world, [100, 50], [4, 4, 4, 4], FRAME_CTX, [0, 0, 1, 1], false, false, [1, 1], [0, 0], 1)
    ring.write(5, mvp, world, [200, 80], [8, 8, 8, 8], FRAME_CTX, [0, 0, 1, 1], true, true, [0.5, 0.5], [10, 20], 0.75)
    expect(writeBuffer).not.toHaveBeenCalled()

    ring.flush()
    expect(writeBuffer).toHaveBeenCalledTimes(1)
    const call = writeBuffer.mock.calls[0]
    expect(call).toBeDefined()
    if (!call) return
    const [buf, byteOffset, data, dataOffset, count] = call
    expect(buf).toBe(ring.buffer)
    expect(byteOffset).toBe(2 * ring.stride)
    expect(dataOffset).toBe((2 * ring.stride) / 4)
    expect(count).toBe((4 * ring.stride) / 4)
    expect(data[dataOffset + 32]).toBe(100)
    expect(data[dataOffset + 3 * (ring.stride / 4) + 32]).toBe(200)
    expect(data[dataOffset + 3 * (ring.stride / 4) + 66]).toBe(0.75)

    ring.flush()
    expect(writeBuffer).toHaveBeenCalledTimes(1)
    ring.dispose()
  })

  it('grows buffer and staging together and clears stale dirty slots', () => {
    const { device, created, writeBuffer } = stubDevice()
    const ring = createFrameRing(device)
    const mvp = mat4Identity()

    ring.write(0, mvp, mvp, [10, 10], [0, 0, 0, 0], FRAME_CTX, [0, 0, 1, 1], false, false, [1, 1], [0, 0], 1)
    ring.ensureCapacity(40)
    expect(created[0]?.destroy).toHaveBeenCalledTimes(1)
    expect(created).toHaveLength(2)

    ring.flush()
    expect(writeBuffer).not.toHaveBeenCalled()

    ring.write(39, mvp, mvp, [42, 24], [0, 0, 0, 0], FRAME_CTX, [0, 0, 1, 1], false, false, [1, 1], [0, 0], 1)
    ring.flush()
    expect(writeBuffer).toHaveBeenCalledTimes(1)
    const call = writeBuffer.mock.calls[0]
    expect(call).toBeDefined()
    if (!call) return
    const [, byteOffset, data, dataOffset, count] = call
    expect(byteOffset).toBe(39 * ring.stride)
    expect(count).toBe(ring.stride / 4)
    expect(data[dataOffset + 32]).toBe(42)
    ring.dispose()
  })
})
