// Environment pacing — when a live environment may bake next.
//
// The law: a deadline keeps its fraction. The next bake is due one interval
// after the last deadline, not after the frame that met it, so 20 bakes a
// second on a 60 Hz canvas gives 20 and not 15. Only a deadline missed by a
// whole interval, as after a wait, starts again from now. This is Chrome
// hand's reflection law (marbleHandEnvironmentLaw.ts
// nextMarbleReflectionTime), which the hook replaces.
//
// Live bakes also share the GPU: over any stretch of wall time, they spend at
// most LIVE_BAKE_GPU_SHARE of it as GPU time, plus a burst of at most
// LIVE_BAKE_GPU_SHARE × LIVE_BAKE_GPU_WINDOW_MS (decisions.md #135). A budget
// refills at that share of wall time up to the burst. A bake starts only
// while the budget is not overdrawn. It is charged the last bake's GPU time
// when it starts and corrected to its own when that arrives. GPU time comes
// from the GPU's own timer (environmentGpuTimer.ts).
//
// The faults: on SwiftShader in an amd64 container (Chrome 159, m2,
// 2026-12-19) Chrome hand's bake took 1.2-1.3 s of GPU time, and a bake on
// every frame the rate allowed kept the page at 1.3-1.5 frames a second while
// the pointer moved. Resting twice each bake's GPU time after it fixed that,
// but cost m2's Metal 45 bakes a second, which fell to 32: a 6 ms bake and its
// 12 ms rest spanned two 60 Hz frames, so a third of the GPU bought half the
// frames.

/** The deadline after a bake at `now` that met deadline `due`. */
export function nextBakeTime(now: number, due: number, maxBakesPerSecond: number): number {
  const interval = 1000 / maxBakesPerSecond
  return Number.isFinite(due) && now - due < interval ? due + interval : now + interval
}

/** The share of wall time live bakes may spend as GPU time; a third leaves the rest of the GPU to the page's frames (decisions.md #135). */
export const LIVE_BAKE_GPU_SHARE = 1 / 3

/**
 * The stretch of wall time whose share live bakes may spend at once: a burst
 * of 16.7 ms, one 60 Hz frame. The smallest window measured whose missed
 * frames were all ones the share forces (decisions.md #135).
 */
export const LIVE_BAKE_GPU_WINDOW_MS = 50

/** GPU milliseconds live bakes may still spend as of `at`; negative once a bake overspent. */
export interface GpuBudget {
  readonly creditMs: number
  readonly at: number
}

const GPU_BURST_MS = LIVE_BAKE_GPU_SHARE * LIVE_BAKE_GPU_WINDOW_MS

/** A budget with its whole burst to spend at `at`. */
export function fullGpuBudget(at: number): GpuBudget {
  return { creditMs: GPU_BURST_MS, at }
}

/** `budget` refilled to `now`. */
export function gpuBudgetAt(budget: GpuBudget, now: number): GpuBudget {
  return { creditMs: Math.min(GPU_BURST_MS, budget.creditMs + (now - budget.at) * LIVE_BAKE_GPU_SHARE), at: Math.max(now, budget.at) }
}

/** `budget` at `now` after spending `gpuMs`; a negative `gpuMs` gives back time charged too high. */
export function spendGpu(budget: GpuBudget, now: number, gpuMs: number): GpuBudget {
  const refilled = gpuBudgetAt(budget, now)
  return { creditMs: Math.min(GPU_BURST_MS, refilled.creditMs - gpuMs), at: refilled.at }
}

/** The earliest a live bake may start under `budget`. */
export function gpuBudgetStart(budget: GpuBudget): number {
  return budget.creditMs >= 0 ? budget.at : budget.at - budget.creditMs / LIVE_BAKE_GPU_SHARE
}
