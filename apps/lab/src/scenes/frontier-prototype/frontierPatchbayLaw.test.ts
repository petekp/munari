import { describe, expect, it } from 'vitest'
import { stepCordPlugs } from './frontierPatchbayLaw'

function plucked(stiffness: number, damping: number, kick: number) {
  const decay = damping / 2
  const omega = Math.sqrt(stiffness - decay * decay)
  return (t: number) => (kick / omega) * Math.exp(-decay * t) * Math.sin(omega * t)
}

const seatedCord = (sagVel = 0, swayVel = 0) => ({ sagOffset: 0, sagVel, swayOffset: 0, swayVel, pos0: { x: 0, y: 0 }, pos1: { x: 0, y: 0 } })

function sagWhileRepatching(frameS: number, untilS: number): Map<number, number> {
  const cord = seatedCord()
  const sagAtMs = new Map<number, number>()
  for (let frame = 1; frame * frameS <= untilS + 1e-9; frame++) {
    stepCordPlugs(cord, 200, 0, 0, -80, frameS)
    sagAtMs.set(Math.round(frame * frameS * 1000), cord.sagOffset)
  }
  return sagAtMs
}

describe('cord springs', () => {
  it('follow the exact plucked motion when each frame is 100 ms', () => {
    const sag = plucked(125, 12.5, 310)
    const sway = plucked(105, 11.5, 160)
    const cord = seatedCord(310, 160)
    for (let frame = 1; frame <= 20; frame++) {
      stepCordPlugs(cord, 0, 0, 0, 0, 0.1)
      expect(Math.abs(cord.sagOffset - sag(frame * 0.1))).toBeLessThan(2.5)
      expect(Math.abs(cord.swayOffset - sway(frame * 0.1))).toBeLessThan(1.5)
    }
  })

  it('sag the same at 60 Hz and 100 ms frames as at 120 Hz while the plugs travel to new jacks', () => {
    const reference = sagWhileRepatching(1 / 120, 1)
    for (const frameS of [1 / 60, 0.1]) {
      for (const [ms, sag] of sagWhileRepatching(frameS, 1)) {
        expect(Math.abs(sag - (reference.get(ms) ?? Number.NaN))).toBeLessThan(1e-6)
      }
    }
    expect(Math.max(...[...reference.values()].map(Math.abs))).toBeGreaterThan(10)
  })

  it('report a plug still away from its jack even on a frame with no step', () => {
    expect(stepCordPlugs(seatedCord(), 50, 0, 0, 0, 0)).toBe(true)
    expect(stepCordPlugs(seatedCord(), 0, 0, 0, 0, 0)).toBe(false)
  })
})
