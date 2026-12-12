import { describe, expect, it } from 'vitest'
import { stepCordSprings } from './frontierPatchbayLaw'

function plucked(stiffness: number, damping: number, kick: number) {
  const decay = damping / 2
  const omega = Math.sqrt(stiffness - decay * decay)
  return (t: number) => (kick / omega) * Math.exp(-decay * t) * Math.sin(omega * t)
}

describe('cord springs', () => {
  it('follow the exact plucked motion when each frame is 100 ms', () => {
    const sag = plucked(125, 12.5, 310)
    const sway = plucked(105, 11.5, 160)
    const cord = { sagOffset: 0, sagVel: 310, swayOffset: 0, swayVel: 160 }
    for (let frame = 1; frame <= 20; frame++) {
      stepCordSprings(cord, 0.1)
      expect(Math.abs(cord.sagOffset - sag(frame * 0.1))).toBeLessThan(2.5)
      expect(Math.abs(cord.swayOffset - sway(frame * 0.1))).toBeLessThan(1.5)
    }
  })
})
