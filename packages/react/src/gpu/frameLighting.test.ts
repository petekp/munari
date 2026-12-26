import { expect, it } from 'vitest'
import { resolveFrameContext } from './webgpu'

const viewport = { left: 0, top: 0, width: 1000, height: 600, cameraZ: 800, dpr: 2 }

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
