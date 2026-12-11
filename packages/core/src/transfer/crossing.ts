// The crossing — the library's threshold guarantee.
//
// A crossing moves content between the two renderers that both believe
// they own the pixels: the compositor (the page at rest) and the canvas
// (meshes wearing the page's capture). Independent consumers repeated this
// protocol before it became law, and each met the same fault: hide the page
// before the canvas has PROVEN it can present, and the content spends a frame
// in nobody's hands. That
// frame is the flicker a viewer reads as a seam. This law exists so no
// consumer can reach that frame (decisions.md #28 and #29).
//
// The protocol is a four-phase machine:
//
//   page ──request──▶ lifting ──evidence──▶ gl
//    ▲                                      │
//    └── landing ◀───────request────────────┘
//
// with one invariant, pinned by tests/conformance/transfer/crossing:
// AT EVERY PHASE, SOMEONE DRAWS. 'page' is the page holding alone.
// 'lifting' is both drawing at once — the canvas warms UNSEEN,
// pixel-aligned with the page, while the page alone is composited
// (crossingPresentation owns that distinction). 'gl' and 'landing'
// are the canvas holding. No reachable state leaves both sides dark.
//
// Two rules do the guarding:
//
// - The page releases on EVIDENCE, never on hope: every incoming
//   presenter has completed stage-one proof (`readinessProve` from an
//   eligible `warm-up` or screen-reaching color draw, decisions.md #25 —
//   not merely an upload queued), while stage-two presentation requires a
//   color-writing draw, and the pixels it will show carry
//   content no older than the lift itself (decisions.md #65). Nothing
//   waits for the content's own motion: it is frozen from the lift's
//   first frame (decisions.md #66), so the capture and the page already
//   agree (decisions.md #68).
// - A request that arrives mid-crossing REVERSES the crossing; it never
//   skips to the far side. Skipping forward past the lift gate would
//   release the page without evidence; skipping back past the landing
//   would drop the canvas at nonzero progress. Both leave the pixels
//   in nobody's hands.
//
// The kernel owns the machine because the machine is renderer-agnostic:
// phases, evidence, reversal, and the progress that consumer motion must
// scale by. The React binding owns the timing of the swap itself
// (commit order, microtasks, r3f frames) and reports evidence in.

export type CrossingPhase = 'page' | 'lifting' | 'gl' | 'landing'

/** What the canvas has proven so far. `required` is the number of
 *  incoming presenters this crossing waits on; `presented` counts those
 *  whose first post-draw presentation boundary has fired. */
export interface CrossingEvidence {
  presented: number
  required: number
  /**
   * Do the pixels those presenters will show carry the content the page
   * copy was showing when the lift was asked for? A presenter proves it
   * can draw; this says WHAT it draws is not older than the ask.
   */
  contentCurrent: boolean
}

export interface CrossingState {
  phase: CrossingPhase
  /**
   * The transition ramp, 0..1 linear. Zero in 'page' and 'lifting' — the
   * canvas must overlap the page pixel-identically until the page has
   * released — rising only in 'gl', falling through 'landing'. A scene's
   * driver shapes it (crossingDrive); without one it steps.
   * Consumers read it through crossingProgress, not raw.
   */
  ramp: number
  /**
   * When the lift's first frame ran, on the clock the binding passes to
   * crossingFrame. Null outside 'lifting' and before that frame. The binding
   * bounds its wait for a current capture from it (captureWaitOver).
   */
  liftStartMs: number | null
}


/** The rest pose: the page holds, no excursion, no dwell. */
export function crossingAtRest(): CrossingState {
  return { phase: 'page', ramp: 0, liftStartMs: null }
}


/**
 * A user's ask: true wants the canvas to hold the content, false wants
 * the page back. Mid-crossing asks reverse — 'lifting' abandons the warm-up
 * (the page never released, so there is nothing to hand back) and 'landing'
 * climbs again from the ramp it had (the canvas never released, so
 * there is nothing to re-prove). Asks that change nothing return the SAME
 * state reference, so a caller can detect a no-op by identity.
 */
export function crossingRequest(state: CrossingState, wantGl: boolean): CrossingState {
  const { phase } = state
  if (wantGl) {
    if (phase === 'page') return { phase: 'lifting', ramp: 0, liftStartMs: null }
    if (phase === 'landing') return { ...state, phase: 'gl' }
  } else {
    if (phase === 'lifting') return { phase: 'page', ramp: 0, liftStartMs: null }
    if (phase === 'gl') return { ...state, phase: 'landing' }
  }
  return state
}

/**
 * One renderer frame of protocol, drawn at `nowMs` on the binding's clock.
 *
 * 'lifting' stamps its first frame and releases the page on the frame the
 * evidence is whole: every required presenter proven and the content they
 * will show current. With no driver the ramp is a step, because nothing is
 * reading it: 'gl' stands at 1 the frame after release, and 'landing' hands
 * the pixels back to the page on its first frame — at zero progress, so the
 * mesh being replaced is geometrically the page it reveals.
 */
export function crossingFrame(
  state: CrossingState,
  evidence: CrossingEvidence,
  nowMs: number,
): CrossingState {
  const { phase } = state
  if (phase === 'page') return state
  if (phase === 'lifting') {
    const proven = evidence.presented >= evidence.required && evidence.contentCurrent
    if (proven) return { phase: 'gl', ramp: 0, liftStartMs: null }
    return state.liftStartMs === null ? { ...state, liftStartMs: nowMs } : state
  }
  if (phase === 'gl') return state.ramp >= 1 ? state : { ...state, ramp: 1 }
  return { phase: 'page', ramp: 0, liftStartMs: null }
}

/**
 * One frame of protocol whose ramp a scene owns rather than the clock.
 *
 * Same phase machine, same evidence gate: a driver decides HOW the ramp
 * moves, never whether the page may let go. `ramp` is the scene's answer
 * for this frame, clamped here — a spring that overshoots to 1.04 must not
 * become a phase the machine has no rule for, and a non-finite answer (a
 * spring divided by a zero timestep) leaves the ramp exactly where it was
 * rather than teleporting the content somewhere nobody asked for.
 *
 * Landing is exact. A driver that decays toward zero reaches 1e-9 and stays
 * there forever, so the page would never take the hold back and the content
 * would sit on the canvas at a progress no one can see is not zero. So an
 * answer at or below zero ends the landing. The canvas first draws one frame
 * at exactly zero, then the page takes the hold. Handing over on the answer's
 * own frame left the canvas's last frame one driver step short of zero. On
 * the logo's 600 ms ramp that was 0.034 after a 20.6 ms frame, a Δ5–8 edge
 * at DPR 2 (decisions.md #28).
 */
export function crossingDrive(
  state: CrossingState,
  evidence: CrossingEvidence,
  nowMs: number,
  ramp: number,
): CrossingState {
  const { phase } = state
  if (phase === 'page' || phase === 'lifting') return crossingFrame(state, evidence, nowMs)
  if (!Number.isFinite(ramp)) return state
  const next = Math.min(1, Math.max(0, ramp))
  if (phase === 'landing' && next <= 0) {
    return state.ramp > 0 ? { ...state, ramp: 0 } : { phase: 'page', ramp: 0, liftStartMs: null }
  }
  if (next === state.ramp) return state
  return { ...state, ramp: next }
}

/** One yes/no per side — the page's compositor and the canvas. Both
 *  theorems below answer in this shape, which is why they can be
 *  compared phase by phase. */
export interface SideFlags {
  page: boolean
  gl: boolean
}

/** Who DRAWS pixels in a phase. The accounting theorem —
 *  `page || gl` for every phase — is the guarantee in law form,
 *  and the conformance contract walks every phase to pin it. Drawing is
 *  not showing: see crossingPresentation for who may be SEEN. */
export function crossingDraws(phase: CrossingPhase): SideFlags {
  return {
    page: phase === 'page' || phase === 'lifting',
    gl: phase !== 'page',
  }
}

/**
 * Who is COMPOSITED — shown to the eye — in a phase. Drawing says who
 * must keep pixels warm; presentation says who may be seen, and the two
 * differ in exactly one place: 'lifting', where the canvas draws warm
 * and UNSEEN while it earns its receipts. Compositing it there puts two
 * copies of the same content on screen at once, and the moment the
 * page's motion displaces it off its twin the viewer sees both — a
 * ghost trailing or leading every animated element through the whole
 * warm-up (decisions.md #29). So the theorem here is exclusive
 * where the drawing one is inclusive: EXACTLY ONE side presents in every
 * phase, and visibility changes hands only at the two handoff edges. A
 * consumer wires this to the canvas's own visibility, never to mount —
 * an unmounted canvas cannot draw, an uncomposited one still can.
 */
export function crossingPresentation(phase: CrossingPhase): SideFlags {
  return {
    page: phase === 'page' || phase === 'lifting',
    gl: phase === 'gl' || phase === 'landing',
  }
}

/**
 * Who HEARS the pointer in a phase. Input follows the eye: this theorem
 * equals crossingPresentation in every phase, and it exists as its own
 * law because the two failed to agree once. Before it, the binding gave
 * the canvas input the moment its mesh registered — a full settle dwell
 * before presentation changed hands — so during 'lifting' every real
 * click routed to the parked, hidden copy while the page copy was the
 * one on screen (measured 2026-08-19, gate:lifting-pointer: 3/3 clicks
 * misrouted, hover feedback dead on the visible copy for the whole
 * dwell). Exclusive like presentation: EXACTLY ONE side hears, and the
 * side that hears is always the side that is seen. The binding also owes
 * each flip an edge burst — the loser's hover twins cleared and its
 * active relayed press cancelled — because this theorem routes the NEXT
 * event and says nothing about state the LAST owner left behind
 * (decisions.md #33).
 */
export function crossingPointer(phase: CrossingPhase): SideFlags {
  return crossingPresentation(phase)
}

/**
 * The eased read of the ramp — smoothstep, so an excursion leaves rest
 * and arrives at full depth with zero velocity. Any consumer motion that
 * would break pixel identity with the page multiplies by this. That makes
 * lift-off a growth
 * instead of a jump and landing an exhale instead of a cut.
 */
export function crossingProgress(ramp: number): number {
  return ramp * ramp * (3 - 2 * ramp)
}

/**
 * A choreography window over the progress: how far through
 * [from, from + distance] the transition is, clamped to 0..1 and linear
 * inside — the same shape as drei's useScroll().range, because our
 * users' hands already know it. Staggering effects is nothing but
 * giving each its own window; every window evaluates to 0 at progress 0
 * and the progress itself eases, so an effect that multiplies a range
 * is zero — with zero velocity — at both handoff edges by construction.
 */
export function crossingRange(progress: number, from: number, distance: number): number {
  if (distance <= 0) return progress >= from ? 1 : 0
  return Math.min(1, Math.max(0, (progress - from) / distance))
}

/**
 * The bell over the same window — 0 → 1 → 0, drei's useScroll().curve —
 * for effects that should exist only during the middle of a transition:
 * zero at both ends of its window wherever the window sits, so
 * it can never violate the handoff-identity law even at full width.
 */
export function crossingCurve(progress: number, from: number, distance: number): number {
  return Math.sin(crossingRange(progress, from, distance) * Math.PI)
}
