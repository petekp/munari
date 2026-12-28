import { describe, expect, it } from 'vitest'
import { LOBE_SCENE, lobeLight, lobeReadings, SMALL_DISC, SMOOTH_ROUGHNESS, WIDE_DISC } from './lobeTruth.mjs'

const { inside, outside } = LOBE_SCENE
const { axis, radius } = WIDE_DISC
const share = (angle: number) => Math.sin(angle) ** 2

describe('lobeLight', () => {
  it('sees only a disc in a mirror at its middle, and only the rest between the two', () => {
    expect(lobeLight(axis, 0.05)).toBeCloseTo(inside, 2)
    expect(lobeLight(SMALL_DISC.axis, 0.05)).toBeCloseTo(inside, 2)
    expect(lobeLight([0.8, -0.6, 0], 0.05)).toBeCloseTo(outside, 2)
  })

  it('gives a matte face the cosine-weighted share of the disc before it', () => {
    expect(lobeLight(axis, 1)).toBeCloseTo(outside + (inside - outside) * share(radius), 2)
    expect(lobeLight(SMALL_DISC.axis, 1)).toBeCloseTo(outside + (inside - outside) * share(SMALL_DISC.radius), 2)
  })
})

describe('lobeReadings', () => {
  const cosines = (smooth: boolean, to: readonly [number, number, number]) => lobeReadings(256)
    .filter(({ roughness }) => SMOOTH_ROUGHNESS.includes(roughness) === smooth)
    .map(({ direction: [x, y, z] }) => x * to[0] + y * to[1] + z * to[2])

  it('reads rough lobes from the middle of the wide disc to a right angle from it', () => {
    expect(Math.max(...cosines(false, axis))).toBeCloseTo(1, 6)
    expect(Math.min(...cosines(false, axis))).toBeCloseTo(0, 6)
  })

  it('reads smooth lobes on both sides of the small disc’s edge', () => {
    expect(Math.max(...cosines(true, SMALL_DISC.axis))).toBeCloseTo(1, 6)
    expect(Math.min(...cosines(true, SMALL_DISC.axis))).toBeLessThan(Math.cos(2 * SMALL_DISC.radius))
  })

  it('leaves out the roughnesses a small atlas has no blurred level for', () => {
    expect(Math.min(...lobeReadings(32).map(({ roughness }) => roughness))).toBe(0.21)
  })
})
