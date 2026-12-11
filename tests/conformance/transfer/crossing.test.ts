// The crossing contract.
//
// The crossing is the library's threshold guarantee: content moving
// between the page's hold (the DOM at rest) and the canvas's hold (a
// mesh wearing the capture) must never spend a frame in nobody's hands.
// Independent consumers repeated the protocol before it became law. The
// reducer under test is pure —
// a whole crossing simulates as ticks — so every clause here walks real
// protocol time.

import { describe, expect, it } from 'vitest'
import {
  captureWaitOver,
  CURRENT_CAPTURE_WAIT_MS,
  crossingAtRest,
  crossingDraws,
  crossingFrame,
  crossingPresentation,
  crossingPointer,
  crossingProgress,
  crossingRequest,
  type CrossingEvidence,
  type CrossingPhase,
  type CrossingState,
} from '@munari/core'

const PHASES: CrossingPhase[] = ['page', 'lifting', 'gl', 'landing']
const ALL: CrossingEvidence = { presented: 6, required: 6, contentCurrent: true }
const NONE: CrossingEvidence = { presented: 0, required: 6, contentCurrent: true }
/** Every presenter has drawn, but what they drew is older than the lift. */
const STALE: CrossingEvidence = { presented: 6, required: 6, contentCurrent: false }
/** Longer than any wait a crossing has ever been given. */
const LONG_MS = 2000

const FRAME_MS = 16

/** Tick the reducer at a fixed frame rate until a predicate holds. */
function tickUntil(
  state: CrossingState,
  evidence: CrossingEvidence,
  done: (s: CrossingState) => boolean,
  maxFrames = 500,
): CrossingState {
  for (let i = 0; i < maxFrames; i++) {
    if (done(state)) return state
    state = crossingFrame(state, evidence, i * FRAME_MS)
  }
  throw new Error(`protocol never reached the expected state: ${JSON.stringify(state)}`)
}

/** Tick the reducer at a fixed frame rate for `ms` of frames. */
function tickFor(state: CrossingState, evidence: CrossingEvidence, ms: number): CrossingState {
  for (let now = 0; now <= ms; now += FRAME_MS) state = crossingFrame(state, evidence, now)
  return state
}

describe('ownership in each phase', () => {
  it.each([
    ['page', { page: true, gl: false }, { page: true, gl: false }],
    ['lifting', { page: true, gl: true }, { page: true, gl: false }],
    ['gl', { page: false, gl: true }, { page: false, gl: true }],
    ['landing', { page: false, gl: true }, { page: false, gl: true }],
  ] as const)('%s keeps drawing, presentation, and input with their owners', (phase, draws, presents) => {
    expect(crossingDraws(phase)).toEqual(draws)
    expect(crossingPresentation(phase)).toEqual(presents)
    expect(crossingPointer(phase)).toEqual(presents)
  })
})

describe('requests', () => {
  it('walks the forward edge: page → lifting on request, lifting → gl only on evidence', () => {
    let s = crossingRequest(crossingAtRest(), true)
    expect(s.phase).toBe('lifting')
    // A request alone moves nothing further: frames without evidence hold.
    s = tickFor(s, NONE, LONG_MS)
    expect(s.phase).toBe('lifting')
  })

  it('reverses from lifting back to page — abandoning a warm-up is free because the page never released', () => {
    let s = crossingRequest(crossingAtRest(), true)
    s = crossingFrame(s, NONE, 100)
    s = crossingRequest(s, false)
    expect(s).toEqual(crossingAtRest())
  })

  it('reverses from landing back to gl without re-proving — the canvas never released', () => {
    let s = crossingRequest(crossingAtRest(), true)
    s = tickUntil(s, ALL, (x) => x.phase === 'gl' && x.ramp >= 1)
    s = crossingRequest(s, false)
    expect(s.phase).toBe('landing')
    // The user changes their mind before the landing frame runs…
    s = crossingRequest(s, true)
    expect(s.phase).toBe('gl')
    // …and the ramp is where it was, never a re-proven zero.
    expect(s.ramp).toBe(1)
  })

  it('never skips: no single request crosses the whole threshold', () => {
    for (const phase of PHASES) {
      for (const want of [true, false]) {
        const s = crossingRequest({ phase, ramp: 0.5, liftStartMs: null }, want)
        const hop = Math.abs(PHASES.indexOf(s.phase) - PHASES.indexOf(phase))
        expect(hop).toBeLessThanOrEqual(1)
      }
    }
  })

  it('returns the identical state for a no-op ask, so callers can detect it by reference', () => {
    const rest = crossingAtRest()
    expect(crossingRequest(rest, false)).toBe(rest)
    const airborne: CrossingState = { phase: 'gl', ramp: 1, liftStartMs: null }
    expect(crossingRequest(airborne, true)).toBe(airborne)
  })
})

describe('the lift gate', () => {
  it('holds while any presenter is unproven, however long the lift has waited', () => {
    let s = crossingRequest(crossingAtRest(), true)
    s = tickFor(s, { presented: 5, required: 6, contentCurrent: true }, LONG_MS)
    expect(s.phase).toBe('lifting')
  })

  // Nothing waits for the content's own motion. The content is frozen from
  // the lift's first frame (decisions.md #66), so a dwell would only hold
  // still pixels still for longer (decisions.md #68).
  it('releases on the first frame the evidence is whole', () => {
    let s = crossingRequest(crossingAtRest(), true)
    s = crossingFrame(s, ALL, 16)
    expect(s.phase).toBe('gl')
  })

  it('keeps the ramp at exactly zero until the page has released', () => {
    let s = crossingRequest(crossingAtRest(), true)
    for (let frame = 0; frame < 500 && s.phase === 'lifting'; frame++) {
      expect(s.ramp).toBe(0)
      s = crossingFrame(s, ALL, 16)
    }
    expect(s.phase).toBe('gl')
    expect(s.ramp).toBe(0)
  })

  // Proving a presenter can draw says nothing about WHAT it drew. A texture
  // holding an older capture releases the page onto pixels the viewer
  // already moved past, which reads as the content stepping backwards for
  // the frames before the fresh capture lands (decisions.md #65).
  it('holds while the proven pixels carry content older than the lift', () => {
    let s = crossingRequest(crossingAtRest(), true)
    s = tickFor(s, STALE, LONG_MS)
    expect(s.phase).toBe('lifting')
    // The capture lands, and the very next frame releases.
    s = crossingFrame(s, ALL, 16)
    expect(s.phase).toBe('gl')
  })

  // The binding bounds its wait for a current capture from this stamp, so the
  // wait counts the whole lift, not the time since the last receipt or frame.
  it("times the capture wait from the lift's first frame, however few frames ran", () => {
    let s = crossingRequest(crossingAtRest(), true)
    expect(captureWaitOver(s, 1e9)).toBe(false)
    s = crossingFrame(s, NONE, 1000)
    s = crossingFrame(s, NONE, 1000 + CURRENT_CAPTURE_WAIT_MS - 1)
    expect(captureWaitOver(s, 1000 + CURRENT_CAPTURE_WAIT_MS - 1)).toBe(false)
    expect(captureWaitOver(s, 1000 + CURRENT_CAPTURE_WAIT_MS)).toBe(true)
  })

  it('starts a new capture wait for each lift', () => {
    let s = crossingRequest(crossingAtRest(), true)
    s = crossingFrame(s, NONE, 0)
    s = crossingRequest(crossingRequest(s, false), true)
    s = crossingFrame(s, NONE, CURRENT_CAPTURE_WAIT_MS)
    expect(captureWaitOver(s, CURRENT_CAPTURE_WAIT_MS + 1)).toBe(false)
  })
})

describe('the ramp', () => {
  // Without a driver nothing reads the ramp, so any duration would only
  // delay the return and `onMotionComplete`. A scene that wants an eased
  // excursion drives it (crossingDrive).
  it('steps to 1 on the first frame after release, and stops there', () => {
    let s: CrossingState = { phase: 'gl', ramp: 0, liftStartMs: null }
    s = crossingFrame(s, ALL, 16)
    expect(s.ramp).toBe(1)
    expect(crossingFrame(s, ALL, 16)).toBe(s)
  })

  it('lands only at zero: the reverse handoff happens at the one progress where mesh and page agree', () => {
    const s = crossingFrame({ phase: 'landing', ramp: 1, liftStartMs: null }, ALL, 16)
    expect(s).toEqual(crossingAtRest())
  })

  it('eases with smoothstep: zero velocity at both ends, half way at half ramp', () => {
    expect(crossingProgress(0)).toBe(0)
    expect(crossingProgress(1)).toBe(1)
    expect(crossingProgress(0.5)).toBe(0.5)
    const eps = 1e-4
    expect(crossingProgress(eps) / eps).toBeLessThan(0.01)
    expect((1 - crossingProgress(1 - eps)) / eps).toBeLessThan(0.01)
  })
})

describe('a whole crossing, both directions', () => {
  it('round-trips page → gl → page with the drawing law honored on every frame', () => {
    let s = crossingAtRest()
    const observed = new Set<CrossingPhase>([s.phase])
    const handoffs: string[] = []
    let holder = 'page'
    const noteHolder = () => {
      const next = crossingPresentation(s.phase).page ? 'page' : 'gl'
      if (next !== holder) handoffs.push(`${holder}→${next}`)
      holder = next
    }
    s = crossingRequest(s, true)
    for (let i = 0; i < 500 && !(s.phase === 'gl' && s.ramp >= 1); i++) {
      observed.add(s.phase)
      noteHolder()
      const { page, gl } = crossingDraws(s.phase)
      expect(page || gl).toBe(true)
      s = crossingFrame(s, ALL, 16)
    }
    expect(s.phase).toBe('gl')
    s = crossingRequest(s, false)
    for (let i = 0; i < 500 && s.phase !== 'page'; i++) {
      observed.add(s.phase)
      noteHolder()
      const { page, gl } = crossingDraws(s.phase)
      expect(page || gl).toBe(true)
      s = crossingFrame(s, ALL, 16)
    }
    expect(s).toEqual(crossingAtRest())
    expect(observed).toEqual(new Set(['page', 'lifting', 'gl', 'landing']))
    noteHolder()
    expect(handoffs).toEqual(['page→gl', 'gl→page'])
  })
})
