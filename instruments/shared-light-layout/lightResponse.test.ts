import { expect, it } from 'vitest'
import { compareScrollPatches, scoreStops } from './lightResponse'

function body(id: string, value: number, x = 20, alpha = 255) {
  return { id, scene: true, x, y: 0, w: 80, h: 40, patch: [[value, value, value, alpha]] }
}

it('distinguishes stale scroll lighting from reference noise and rejects a moved material', () => {
  const previous = body('metal', 10, 0)
  const natural = body('metal', 10)
  const fresh = body('metal', 35)
  const repeat = body('metal', 34)
  expect(compareScrollPatches(previous, natural, fresh, repeat)).toEqual({
    id: 'metal', error: 25, noise: 1, referenceChange: 25,
  })
  expect(() => compareScrollPatches(previous, body('metal', 10, 21), fresh, repeat)).toThrow(/moved/)
  expect(() => compareScrollPatches(previous, natural, fresh, body('metal', 34, 20, 0))).toThrow(/patch/)
})

it('finds the one material disconnected from a shared light while its sibling responds', () => {
  const images = [20, 45, 35, 20].map((value) => ({ rows: [body('toolbar', value), body('button', 40)] }))
  const result = scoreStops([{ images }], ['toolbar', 'button'])
  expect(result.passed).toEqual(['toolbar'])
  expect(result.misses).toEqual(['button'])
  expect(result.uncovered).toEqual([])
})

it('requires opaque, aligned samples and a response greater than the repeated-position noise', () => {
  const images = [20, 25, 23, 25].map((value, i) => ({
    rows: [body('noisy', value), body('shifted', value, i === 2 ? 30 : 20), body('clear', value, 20, 0)],
  }))
  const result = scoreStops([{ images }], ['noisy', 'shifted', 'clear', 'outside'])
  expect(result.passed).toEqual([])
  expect(result.misses).toEqual(['noisy'])
  expect(result.uncovered).toEqual(['shifted', 'clear', 'outside'])
})
