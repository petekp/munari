import { afterEach, expect, it, vi } from 'vitest'
import { asGpu } from './gpuTestDoubles'
import { takeLateLift, timeMeshWork } from './meshWork'
import { fillPlaneNormals, hasPlaneNormals } from './planeNormals'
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

function bend(geometry: ReturnType<typeof devicePlane>['geometry'], turn: number) {
  for (let i = 0; i < geometry.vertexCount; i++) {
    const angle = (geometry.uvs[i * 2] ?? 0) * turn
    geometry.positions[i * 3] = 120 * Math.sin(angle)
    geometry.positions[i * 3 + 2] = 120 * (1 - Math.cos(angle))
  }
  geometry.updatePositions()
}

/** A page whose every look at the clock costs `lookMs`. */
function stubFrames(lookMs = 1) {
  let nowMs = 0
  const timeline = { currentTime: 0 }
  vi.stubGlobal('document', { timeline })
  vi.spyOn(performance, 'now').mockImplementation(() => (nowMs += lookMs))
  return { next: () => { timeline.currentTime += 16 }, spend: (ms: number) => { nowMs += ms } }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('sends a flat plane one value per vertex once, and a bent plane its directions once per bend', () => {
  stubFrames()
  const { geometry, sent } = devicePlane()
  fillPlaneNormals(geometry, SLOT, false)
  fillPlaneNormals(geometry, SLOT, false)
  expect(sent().map((data) => data.length)).toEqual([geometry.vertexCount * 4])

  bend(geometry, 2)
  fillPlaneNormals(geometry, SLOT, false)
  fillPlaneNormals(geometry, SLOT, false)
  expect(sent()).toHaveLength(2)
  const directions = sent().at(-1) ?? new Float32Array()
  for (let i = 0; i < geometry.vertexCount; i++) {
    const angle = (geometry.uvs[i * 2] ?? 0) * 2
    expect(directions[i * 4]).toBeCloseTo(-Math.sin(angle), 1)
    expect(directions[i * 4 + 2]).toBeCloseTo(Math.cos(angle), 1)
    expect(directions[i * 4 + 3]).toBe(1)
  }
})

it('fills two planes over several frames with the directions each would get in one go, and sends each once', () => {
  const frames = stubFrames()
  const turns = [2, -1.2]
  const expected = turns.map((turn) => {
    const { geometry, sent } = devicePlane()
    bend(geometry, turn)
    fillPlaneNormals(geometry, SLOT, false)
    return sent().at(-1)
  })
  const planes = turns.map((turn) => {
    const plane = devicePlane()
    bend(plane.geometry, turn)
    return plane
  })
  let taken = 0
  while (planes.some(({ geometry }) => !hasPlaneNormals(geometry)) && taken < 100) {
    frames.next()
    taken += 1
    for (const { geometry } of planes) fillPlaneNormals(geometry, SLOT, true)
    for (const { geometry, sent } of planes) expect(sent()).toHaveLength(hasPlaneNormals(geometry) ? 2 : 1)
  }
  expect(taken).toBeGreaterThan(5)
  expect(planes.map(({ sent }) => sent().at(-1))).toEqual(expected)
})

it('starts a plane over when it bends again between two slices', () => {
  const frames = stubFrames()
  const bentOnce = devicePlane()
  bend(bentOnce.geometry, 2)
  fillPlaneNormals(bentOnce.geometry, SLOT, false)

  const { geometry, sent } = devicePlane()
  bend(geometry, 0.7)
  frames.next()
  fillPlaneNormals(geometry, SLOT, true)
  bend(geometry, 2)
  for (let i = 0; i < 100 && !hasPlaneNormals(geometry); i++) {
    frames.next()
    fillPlaneNormals(geometry, SLOT, true)
  }
  expect(sent().at(-1)).toEqual(bentOnce.sent().at(-1))
})

it('gives a plane time in every frame beside bends that spend more than every frame has', () => {
  const frames = stubFrames(0.1)
  const { geometry } = devicePlane()
  bend(geometry, 2)
  let taken = 0
  while (!hasPlaneNormals(geometry) && taken < 100) {
    frames.next()
    taken += 1
    timeMeshWork(() => frames.spend(10))
    fillPlaneNormals(geometry, SLOT, true)
  }
  expect(taken).toBeLessThan(8)
})

it('lets one late lift go per frame, also while the page timeline stands still', () => {
  const frames = stubFrames(0.1)
  frames.next()
  expect([takeLateLift(), takeLateLift()]).toEqual([true, false])
  frames.next()
  expect([takeLateLift(), takeLateLift()]).toEqual([true, false])
  frames.spend(110)
  expect([takeLateLift(), takeLateLift()]).toEqual([true, false])
})
