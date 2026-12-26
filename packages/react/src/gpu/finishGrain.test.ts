import { describe, expect, it } from 'vitest'
import { resolveFinish, type SurfaceFinish } from '../primitives/surface/surfaceFinish'
import { packFinishUniforms } from './finishLookup'

const brushed = (angle?: number): SurfaceFinish => ({
  color: '#345678',
  anisotropy: { amount: 1, rotation: 0 },
  detail: { kind: 'brushed', scale: 1, depth: 0.05, ...(angle === undefined ? null : { angle }) },
})

describe('a turned grain', () => {
  it.each([30, 90, -45])('turns the highlight with a grain turned %i degrees clockwise', (angle) => {
    const turn = (angle * Math.PI) / 180
    const [amount, rotation] = packFinishUniforms(resolveFinish(brushed(angle))).anisoFilm
    expect(amount * Math.cos(rotation)).toBeCloseTo(Math.cos(turn), 6)
    expect(amount * Math.sin(rotation)).toBeCloseTo(-Math.sin(turn), 6)
  })

  it('sends the values a finish without an angle sends when the angle is 0', () => {
    expect(packFinishUniforms(resolveFinish(brushed(0)))).toEqual(packFinishUniforms(resolveFinish(brushed())))
  })
})
