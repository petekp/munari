import { describe, expect, it } from 'vitest'
import { resolveShadowLight } from './webgpu'
import { computeShadowProjection } from './surfaceShadow'

describe('computeShadowProjection & lighting rig', () => {
  it('sizes the shadow quad strictly by active margin and projects smoothly onto z = 0', () => {
    const pointOverhead = [0, 0, 750] as const
    const atRest = computeShadowProjection([340, 200], { x: 0, y: 0, z: 0 }, pointOverhead, 54)
    expect(atRest.visible).toBe(true)
    expect(atRest.cardHalf[0]).toBeCloseTo(170, 0)
    expect(atRest.cardHalf[1]).toBeCloseTo(100, 0)
    expect(atRest.quadHalf[0]).toBeCloseTo(224, 0)
    expect(atRest.quadHalf[1]).toBeCloseTo(154, 0)

    const pointOffAxis = [-200, 150, 750] as const
    const lifted = computeShadowProjection([340, 200], { x: 0, y: 0, z: 32 }, pointOffAxis, 24)
    expect(lifted.visible).toBe(true)
    const centerX = (lifted.verts[0] + lifted.verts[2] + lifted.verts[4] + lifted.verts[6]) * 0.25
    const centerY = (lifted.verts[1] + lifted.verts[3] + lifted.verts[5] + lifted.verts[7]) * 0.25
    expect(centerX).toBeGreaterThan(5)
    expect(centerY).toBeLessThan(-4)

    // Crossing from z = 0 to tiny positive elevation produces zero discontinuous z-offset jump.
    const scaledFlat = computeShadowProjection([340, 200], { x: 0, y: 0, z: 0, sx: 1.2, sy: 0.85 }, pointOverhead, 24)
    const scaledJustLifted = computeShadowProjection([340, 200], { x: 0, y: 0, z: 0.02, sx: 1.2, sy: 0.85 }, pointOverhead, 24)
    expect(scaledFlat.cardHalf[0]).toBeCloseTo(scaledJustLifted.cardHalf[0], 1)
    expect(scaledFlat.cardHalf[1]).toBeCloseTo(scaledJustLifted.cardHalf[1], 1)
    expect(scaledFlat.quadHalf[0]).toBeCloseTo(scaledJustLifted.quadHalf[0], 1)
    expect(scaledFlat.quadHalf[1]).toBeCloseTo(scaledJustLifted.quadHalf[1], 1)
  })

  it('resolves point key uniformly for studio, {}, and partial keys, and null for none', () => {
    const vp = { left: 0, top: 0, width: 1280, height: 800 }
    const studioLight = resolveShadowLight(vp, 'studio')
    expect(studioLight).not.toBeNull()
    expect(resolveShadowLight(vp, {})).toEqual(studioLight)
    expect(resolveShadowLight(vp, { key: { x: 640 } })).toEqual(studioLight)
    expect(resolveShadowLight(vp, 'none')).toBeNull()
    expect(resolveShadowLight(vp, { key: { brightness: 0 } })).toBeNull()
    expect(resolveShadowLight(vp, { key: { x: 640, y: 200, z: 500 } })).toEqual([0, 200, 500])
  })
})
