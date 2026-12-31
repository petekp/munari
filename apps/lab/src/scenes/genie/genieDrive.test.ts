import { describe, expect, it } from 'vitest'
import {
  DRIVE_DEFAULTS,
  driveCommit,
  driveGrabStep,
  driveReleaseState,
  drivePresentationStep,
  heldClockStart,
  driveSpringPresentationStep,
  driveSpringStep,
  easeInOutCubic,
  POUR_IN_END,
  pourIn,
  pourOut,
  restingDrive,
} from './genieDrive'

// The drive's contracts. The warp law (genieLaw) owns SHAPE; this file
// owns TIME: how t moves when a clock, a hand, or a release owns it.
// The perceptual floor here is the release budget — a flung sheet must
// come to rest fast enough to read as an object with mass, not a tween
// that was interrupted: settled within 400ms from ANY reachable state.

const P = DRIVE_DEFAULTS
const DT = 1 / 120

describe('easings', () => {
  it('easeInOutCubic pins its endpoints and its symmetry', () => {
    expect(easeInOutCubic(0)).toBe(0)
    expect(easeInOutCubic(1)).toBe(1)
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 12)
  })

  it('pourOut leaves gently and ARRIVES WITH SPEED — the pour-out ease exists so the restore lands with momentum for the settle to consume', () => {
    expect(pourOut(0)).toBe(0)
    expect(pourOut(1)).toBeCloseTo(1, 12)
    // Strictly monotone: the pour never pauses or backs up.
    let prev = 0
    for (let i = 1; i <= 200; i++) {
      const f = pourOut(i / 200)
      expect(f).toBeGreaterThan(prev)
      prev = f
    }
    // End slope in [0.6, 1.0] of linear speed: real arrival velocity,
    // not an ease-out kiss (0) and not a cliff (>1.6).
    const h = 1e-3
    const endSlope = (pourOut(1) - pourOut(1 - h)) / h
    expect(endSlope).toBeGreaterThan(0.6)
    expect(endSlope).toBeLessThan(1.0)
    // Start slope near zero: it peels out of the mouth, not jumps.
    const startSlope = pourOut(h) / h
    expect(startSlope).toBeLessThan(0.2)
  })

  it('pourIn leaves the desk moving and reaches the dock at the speed the ring is given', () => {
    expect(pourIn(0)).toBe(0)
    expect(pourIn(1)).toBeCloseTo(1, 12)
    let prev = 0
    for (let i = 1; i <= 200; i++) {
      const f = pourIn(i / 200)
      expect(f).toBeGreaterThan(prev)
      prev = f
    }
    const h = 1e-4
    const startSlope = pourIn(h) / h
    expect(startSlope).toBeGreaterThan(0.25)
    expect(startSlope).toBeLessThan(0.35)
    const endSlope = (pourIn(1) - pourIn(1 - h)) / h
    expect(endSlope).toBeCloseTo(POUR_IN_END, 2)
  })
})

describe('commit rule', () => {
  it('a strong flick decides, wherever the sheet is', () => {
    expect(driveCommit(0.1, P.commitV + 0.1, P)).toBe(1)
    expect(driveCommit(0.9, -(P.commitV + 0.1), P)).toBe(0)
  })

  it('a gentle release falls to the nearer fate by position', () => {
    expect(driveCommit(P.commitT - 0.05, 0, P)).toBe(0)
    expect(driveCommit(P.commitT + 0.05, 0, P)).toBe(1)
  })

  it('a sub-threshold drift does not override position', () => {
    expect(driveCommit(0.9, -(P.commitV - 0.1), P)).toBe(1)
    expect(driveCommit(0.1, P.commitV - 0.1, P)).toBe(0)
  })
})

describe('release spring', () => {
  it('settles within the 400ms budget from any grab state, never leaving [0, 1]', () => {
    for (let t0 = 0; t0 <= 1.0001; t0 += 0.1) {
      for (const v0 of [-P.vMax, -2, 0, 2, P.vMax]) {
        for (const target of [0, 1] as const) {
          let s = { t: t0, v: v0 }
          let elapsed = 0
          let done = false
          while (elapsed < 0.5 && !done) {
            const next = driveSpringStep(s, target, DT, P)
            expect(next.t).toBeGreaterThanOrEqual(0)
            expect(next.t).toBeLessThanOrEqual(1)
            s = { t: next.t, v: next.v }
            done = next.done
            elapsed += DT
          }
          expect(done).toBe(true)
          expect(elapsed).toBeLessThanOrEqual(0.4)
          expect(s.t).toBe(target)
        }
      }
    }
  })

  it('done means AT the target exactly — the swap frame reads t, and identity is only exact at 0', () => {
    let s = { t: 0.3, v: 0 }
    for (let i = 0; i < 200; i++) {
      const next = driveSpringStep(s, 0, DT, P)
      s = { t: next.t, v: next.v }
      if (next.done) break
    }
    expect(s.t).toBe(0)
    expect(s.v).toBe(0)
  })

  it('reaching the target wall IS the landing: momentum crosses into arrivalV, in proportion to the fling', () => {
    // Spring until contact, wobble after contact — the drive reports the
    // crossing speed once, and the settle law decides whether that much
    // momentum is even perceptible.
    const run = (t0: number, v0: number) => {
      let s = { t: t0, v: v0 }
      let handoff = 0
      for (let i = 0; i < 400; i++) {
        const next = driveSpringStep(s, 0, DT, P)
        handoff = Math.max(handoff, next.arrivalV)
        s = { t: next.t, v: next.v }
        if (next.done) break
      }
      return handoff
    }
    const flung = run(0.5, -P.vMax)
    const gentle = run(0.05, 0)
    expect(flung).toBeGreaterThan(0)
    expect(gentle).toBeGreaterThanOrEqual(0)
    expect(gentle).toBeLessThan(flung * 0.2)
  })

  it('preserves the analytic path when the spring accelerates beyond the entry velocity limit', () => {
    // Detail #36: t=0.46 and v=0 was a stationary release, yet repeated
    // clamping halved its landing impulse on a 60Hz display. Compare equal
    // elapsed time before contact, where the analytic solution composes.
    for (const t of [0.1, 0.46, 0.54, 0.9]) {
      for (const target of [0, 1] as const) {
        const initial = { t, v: 0 }
        const expected = driveSpringStep(initial, target, 0.1, P)
        for (const hz of [30, 60, 120, 240]) {
          let state = initial
          for (let frame = 0; frame < hz / 10; frame++) {
            state = driveSpringStep(state, target, 1 / hz, P)
          }
          expect(state.t).toBeCloseTo(expected.t, 11)
          expect(state.v).toBeCloseTo(expected.v, 11)
        }
      }
    }
    expect(driveSpringStep({ t: 0.46, v: 0 }, 1, 0.04, P).v).toBeGreaterThan(P.vMax)
  })
})

describe('grab tracking', () => {
  it('the sheet is wherever the hand says, clamped to the drain', () => {
    expect(driveGrabStep({ t: 0.5, v: 0 }, 0.62, DT).t).toBe(0.62)
    expect(driveGrabStep({ t: 0.5, v: 0 }, -0.2, DT).t).toBe(0)
    expect(driveGrabStep({ t: 0.5, v: 0 }, 1.4, DT).t).toBe(1)
  })

  it('velocity estimate converges on a steady drag within five frames', () => {
    // A hand moving at a constant 2 t/s: the estimate must be usable by
    // the commit rule almost immediately, or a quick flick reads as 0.
    let s = { t: 0, v: 0 }
    for (let i = 1; i <= 5; i++) {
      s = driveGrabStep(s, i * 2 * DT, DT)
    }
    expect(s.v).toBeGreaterThan(1.2)
    expect(s.v).toBeLessThan(2.8)
  })

  it('a flick up from the dock released before the first grab step restores', () => {
    const drive = { ...restingDrive(), mode: 'grab' as const, t: 1, grabT: 0.7, grabAt: 1000, target: 0 as const }
    const from = driveReleaseState(drive, 1006)
    expect(from.t).toBe(0.7)
    expect(driveCommit(from.t, from.v, P)).toBe(0)
  })

  it('a flick with no time between grip and release still restores', () => {
    const drive = { ...restingDrive(), mode: 'grab' as const, t: 1, grabT: 0.7, grabAt: 1000, target: 0 as const }
    const from = driveReleaseState(drive, 1000)
    expect(driveCommit(from.t, from.v, P)).toBe(0)
  })

  it('a release counts the travel since the last grab step', () => {
    const drive = { ...restingDrive(), mode: 'grab' as const, t: 1, v: 0, grabT: 0.6, grabAt: 1000, target: 0 as const }
    const from = driveReleaseState(drive, 1016)
    expect(from.t).toBe(0.6)
    expect(driveCommit(from.t, from.v, P)).toBe(0)
  })
})

describe('presentation handoff', () => {
  it('catches a hidden pointer target without one large visible jump', () => {
    let shown = 0
    for (let i = 0; i < 20; i++) {
      const next = drivePresentationStep(shown, 0.7, DT, P.vMax)
      expect(next - shown).toBeLessThanOrEqual(P.vMax * DT + 1e-12)
      shown = next
    }
    expect(shown).toBe(0.7)
  })

  it('keeps fast acquired springs visually aligned through either landing', () => {
    // The raw spring can exceed the input limit under its own acceleration.
    // A second presentation clamp used to hide a dock-bound sheet at 95%
    // progress, or start the rest wobble before the visible sheet was home.
    for (const initial of [{ t: 0.1, v: 1.2 }, { t: 0.1, v: 6 }, { t: 0.9, v: -1.2 }, { t: 0.9, v: -6 }]) {
      const target = driveCommit(initial.t, initial.v, P)
      const expected = driveSpringStep(initial, target, 0.1, P)
      for (const hz of [30, 60, 120, 240]) {
        let state = { ...initial, visibleT: initial.t, arrivalV: 0, done: false }
        for (let frame = 0; frame < hz / 10; frame++) {
          state = driveSpringPresentationStep(state, state.visibleT, target, 1 / hz, P)
          expect(state.visibleT).toBe(state.t)
        }
        expect(state.visibleT).toBeCloseTo(expected.t, 11)
        expect(state.v).toBeCloseTo(expected.v, 11)
        for (let frame = 0; frame < hz * 0.3 && !state.done; frame++) {
          state = driveSpringPresentationStep(state, state.visibleT, target, 1 / hz, P)
          expect(state.visibleT).toBe(state.t)
        }
        expect(state.done).toBe(true)
        expect(state.visibleT).toBe(target)
      }
    }
  })

  it('preserves release momentum while an acquired sheet catches its hidden pointer target', () => {
    const releases = [
      { t: 0.7, v: 3, visibleT: 0, target: 1 },
      { t: 0.3, v: -3, visibleT: 1, target: 0 },
      // Escape can restore the prior destination against the current velocity.
      { t: 0.99, v: -6, visibleT: 1, target: 1 },
      { t: 0.01, v: 6, visibleT: 0, target: 0 },
      { t: 0.99, v: -6, visibleT: 0, target: 1 },
      { t: 0.01, v: 6, visibleT: 1, target: 0 },
    ] as const
    for (const { target, ...initial } of releases) {
      for (const hz of [30, 60, 120, 240]) {
        let state: ReturnType<typeof driveSpringPresentationStep> = { ...initial, arrivalV: 0, done: false }
        let elapsed = 0
        while (state.visibleT !== state.t && elapsed < 0.2) {
          const before = state.visibleT
          state = driveSpringPresentationStep(state, state.visibleT, target, 1 / hz, P)
          elapsed += 1 / hz
          expect(Math.abs(state.visibleT - before)).toBeLessThanOrEqual(P.vMax / hz + 1e-12)
          expect(state.t).toBe(initial.t)
          expect(state.v).toBe(initial.v)
          expect(state.done).toBe(false)
          expect(state.arrivalV).toBe(0)
        }
        expect(state.visibleT).toBe(initial.t)
        while (!state.done && elapsed < 0.4) {
          state = driveSpringPresentationStep(state, state.visibleT, target, 1 / hz, P)
          elapsed += 1 / hz
        }
        expect(state.done).toBe(true)
        expect(state.visibleT).toBe(target)
        expect(elapsed).toBeLessThanOrEqual(0.4)
      }
    }
  })
})

describe('heldClockStart', () => {
  it('counts a short handoff from the press and a long one for a tenth of a second', () => {
    const press = 5
    let start = heldClockStart(null, press)
    start = heldClockStart(start, press + 0.08)
    expect(press + 0.08 - start).toBeCloseTo(0.08)
    start = heldClockStart(start, press + 2)
    expect(press + 2 - start).toBeCloseTo(0.1)
  })
})
