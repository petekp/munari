import { expect, it } from 'vitest'
import { createSurfaceLight } from '../primitives/surface/surfaceLight'
import { writePanel } from './framePanel'
import { resolveFrameContext } from './webgpu'

const viewport = { left: 0, top: 0, width: 1000, height: 600, cameraX: 0, cameraY: 0, cameraZ: 800, dpr: 2 }

it('lights finishes from the rim direction and in the colors lighting names', () => {
  const fromRight = { direction: 90, elevation: 0, color: '#00ff00' }
  const { tail } = resolveFrameContext(viewport, { key: { color: '#ff0000' }, rim: fromRight }, 0, 16)
  const [right, up, out] = tail.slice(12, 15)
  expect(right).toBeCloseTo(1, 6)
  expect(up).toBeCloseTo(0, 6)
  expect(out).toBeCloseTo(0, 6)
  expect([...tail.slice(28, 31)]).toEqual([1, 0, 0])
  expect([...tail.slice(32, 35)]).toEqual([0, 1, 0])
})

it('writes the panel where the finishes read it', () => {
  const tail = new Float32Array(16)
  writePanel(tail, 0, viewport, { direction: 90, elevation: 0, width: 90, height: 90, softness: 0, color: '#ff0000' })
  const [right, up, out, present] = tail.slice(8, 12)
  expect(right).toBeCloseTo(1, 6)
  expect(up).toBeCloseTo(0, 6)
  expect(out).toBeCloseTo(0, 6)
  expect(present).toBe(1)
  expect(tail[3]).toBeCloseTo(1, 6)
  expect(tail[7]).toBeCloseTo(1, 6)
  expect(tail[12]).toBeGreaterThan(1)
  expect([...tail.slice(13, 16)]).toEqual([0, 0, 0])
})

it.each([[0, 0], [130, -240]])('stands a panel where a flat card shows it at the light, from a camera at %i, %i', (cameraX, cameraY) => {
  const tail = new Float32Array(16)
  writePanel(tail, 0, { ...viewport, cameraX, cameraY }, { at: createSurfaceLight({ x: 900, y: 100 }) })
  const [right = 0, up = 0, out = 0] = tail.slice(8, 11)
  expect(cameraX + (right / out) * viewport.cameraZ).toBeCloseTo(400, 3)
  expect(cameraY + (up / out) * viewport.cameraZ).toBeCloseTo(200, 3)
})
