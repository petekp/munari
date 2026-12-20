// Stress faults — records a check from a list of faults: it passes exactly
// when the list is empty, and its detail names the first few faults.
//
// The law: a check built this way cannot pass while any fault it found is
// listed, and a list that is empty says what was covered, so a check that
// looked at nothing shows it in its detail.
//
// Ownership: sections collect faults; this module owns the pass rule and the
// detail's length.

import type { StressContext } from './stressHarness'

// Faults a detail lists: enough to show the pattern across cards, few enough
// to read in the gate's one-line report.
const FAULTS_SHOWN = 6

/** Makes check `name`: it passes when `faults` is empty, with `covered` as its detail. */
export function checkFaults(ctx: StressContext, name: string, faults: readonly string[], covered: string): void {
  ctx.check(name, faults.length === 0, faults.length === 0 ? covered : faults.slice(0, FAULTS_SHOWN).join('; '))
}

/** Makes check `name` from a predicate; the failing detail is built only when it fails. */
export function checkOutcome(ctx: StressContext, name: string, pass: boolean, passDetail: string, failDetail: () => string): void {
  ctx.check(name, pass, pass ? passDetail : failDetail())
}
