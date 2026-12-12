// Letter spring — the underdamped spring scene-mode letters ride toward each
// new pose, for the dodge in logoScene and the hop in logoMotion.
//
// The law: the spring integrates semi-implicit Euler in steps no longer than
// SPRING_MAX_STEP_S, however long the frame step it is handed.
//
// The fault: logoScene's dodge passed a whole canvas frame step, up to 100 ms
// (decisions.md #114), to one step. At 0.1 s a letter chasing a target 1 away
// went to 0.9, then 0.81, flipping velocity every frame instead of
// overshooting once (decisions.md #87; re-review, 2026-12-12).
//
// Ownership: callers own the spring state and any rest snapping.

/** The longest step the spring integrates in one go. */
export const SPRING_MAX_STEP_S = 1 / 60

/** The spring advanced by `dt` seconds. Damping sits below critical
 *  (2·√stiffness ≈ 19) on purpose: a letter should overshoot and
 *  settle — arrive like a thing with mass, not fade like a tween. */
export function springStep(
  x: number,
  v: number,
  target: number,
  dt: number,
  stiffness = 90,
  damping = 12,
): [number, number] {
  for (let left = dt; left > 0; left -= SPRING_MAX_STEP_S) {
    const h = Math.min(left, SPRING_MAX_STEP_S)
    v += (-stiffness * (x - target) - damping * v) * h
    x += v * h
  }
  return [x, v]
}

export interface Spring {
  x: number
  v: number
}

/** Advances `s` toward `target` by `dt` seconds. */
export function stepSpring(s: Spring, target: number, dt: number): void {
  const [x, v] = springStep(s.x, s.v, target, dt)
  s.x = x
  s.v = v
}
