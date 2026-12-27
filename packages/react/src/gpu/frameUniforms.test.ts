import { describe, expect, it } from 'vitest'
import { spreadDepth } from './frameUniforms'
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
