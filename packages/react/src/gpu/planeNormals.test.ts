import { expect, it } from 'vitest'
import { asGpu } from './gpuTestDoubles'
import { fillPlaneNormals } from './planeNormals'
import { createPlaneGeometry } from './surfacePlane'

const SLOT = 13

function devicePlane() {
  const writes = new Map<GPUBuffer, Float32Array[]>()
  const device = asGpu<GPUDevice>({
    createBuffer: ({ size }: GPUBufferDescriptor) => asGpu<GPUBuffer>({ size, destroy() {} }),
    queue: asGpu<GPUQueue>({
      writeBuffer(buffer: GPUBuffer, _offset: number, data: ArrayBuffer | ArrayBufferView<ArrayBuffer>) {
        if (data instanceof ArrayBuffer) writes.set(buffer, [...(writes.get(buffer) ?? []), new Float32Array(data.slice(0))])
      },
    }),
  })
  const geometry = createPlaneGeometry(device, 240, 100, 12, 2, 10, 10)
  const sent = () => {
    const buffer = geometry.extraBuffers.get(SLOT)
    return buffer ? writes.get(buffer) ?? [] : []
  }
  return { geometry, sent }
}

it('sends a flat plane one value per vertex once, and a bent plane its directions once per bend', () => {
  const { geometry, sent } = devicePlane()
  fillPlaneNormals(geometry, SLOT)
  fillPlaneNormals(geometry, SLOT)
  expect(sent().map((data) => data.length)).toEqual([geometry.vertexCount * 4])

  for (let i = 0; i < geometry.vertexCount; i++) {
    const angle = (geometry.uvs[i * 2] ?? 0) * 2
    geometry.positions[i * 3] = 120 * Math.sin(angle)
    geometry.positions[i * 3 + 2] = 120 * (1 - Math.cos(angle))
  }
  geometry.updatePositions()
  fillPlaneNormals(geometry, SLOT)
  fillPlaneNormals(geometry, SLOT)
  expect(sent()).toHaveLength(2)
  const directions = sent().at(-1) ?? new Float32Array()
  for (let i = 0; i < geometry.vertexCount; i++) {
    const angle = (geometry.uvs[i * 2] ?? 0) * 2
    expect(directions[i * 4]).toBeCloseTo(-Math.sin(angle), 1)
    expect(directions[i * 4 + 2]).toBeCloseTo(Math.cos(angle), 1)
    expect(directions[i * 4 + 3]).toBe(1)
  }
})
