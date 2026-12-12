import { describe, expect, it } from 'vitest'
import { springStep } from './logoSpringLaw'

describe('the letter spring', () => {
  it('settles on its target', () => {
    let x = 0
    let v = 0
    for (let i = 0; i < 600; i++) [x, v] = springStep(x, v, 100, 1 / 120)
    expect(x).toBeCloseTo(100, 1)
    expect(Math.abs(v)).toBeLessThan(0.5)
  })

  it('overshoots on the way — arrives with mass, not as a fade', () => {
    let x = 0
    let v = 0
    let peak = 0
    for (let i = 0; i < 600; i++) {
      ;[x, v] = springStep(x, v, 100, 1 / 120)
      peak = Math.max(peak, x)
    }
    expect(peak).toBeGreaterThan(100)
  })

  it('follows the exact spring motion when each frame is 100 ms', () => {
    const decay = 6
    const omega = Math.sqrt(90 - decay * decay)
    const exact = (t: number) => 100 - 100 * Math.exp(-decay * t) * (Math.cos(omega * t) + (decay / omega) * Math.sin(omega * t))
    let x = 0
    let v = 0
    for (let frame = 1; frame <= 20; frame++) {
      ;[x, v] = springStep(x, v, 100, 0.1)
      expect(Math.abs(x - exact(frame * 0.1))).toBeLessThan(10)
    }
  })

})
