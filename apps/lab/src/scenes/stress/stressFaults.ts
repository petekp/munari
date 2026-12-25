// Stress faults — records a check from a list of faults: it passes exactly
// when the list is empty, and its detail names the first few faults.
//
// The law: a check built this way cannot pass while any fault it found is
// listed, and a list that is empty says what was covered, so a check that
// looked at nothing shows it in its detail.
//
// Ownership: sections collect faults; this module owns the pass rule and the
// detail's length.

import type { SurfaceStatus } from '@petepetrash/munari/gpu'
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

/**
 * The first few `/gpu` statuses `failing` picks, for a failing check's detail.
 * `showCopyBehind` also marks each status whose copy is stale.
 */
export function describeStatuses(
  statuses: readonly (SurfaceStatus | null)[], failing: (status: SurfaceStatus | null) => boolean, noun: 'card' | 'element',
  { showCopyBehind = false }: { readonly showCopyBehind?: boolean } = {},
): string {
  return statuses
    .map((status, index) => ({ index, status }))
    .filter(({ status }) => failing(status))
    .slice(0, FAULTS_SHOWN)
    .map(({ index, status }) => `${noun} ${index}: ${status ? `${status.presentation ?? 'null'}${status.isTransitioning ? ' moving' : ''}${showCopyBehind && status.copyBehind ? ' behind' : ''} ${status.waitingFor ?? status.reason ?? ''}` : 'no status'}`)
    .join('; ')
}
