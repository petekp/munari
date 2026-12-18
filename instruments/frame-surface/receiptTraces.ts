// Receipt traces — the frame-surface gate's checks of a receipt sequence's
// order and surface epochs.
//
// The law: each hold period draws under a fresh surface epoch, and receipts
// arrive in the order the gate expects. Ownership: these pure checks;
// main.tsx assembles the evidence they read.

/** A0 and A2 share the first surface's epoch, B0 and B2 share the
 *  replacement's, and each reacquired hold (B4, B6, B8) gets a higher epoch
 *  than the one before it. */
export function epochsFreshPerHandoff(epochs: readonly number[]): boolean {
  if (epochs.length !== 7) return false
  const [a0 = 0, a2 = 0, b0 = 0, b2 = 0, b4 = 0, b6 = 0, b8 = 0] = epochs
  return a0 > 0 && a0 === a2 && b0 === b2 && b0 > a2 && b4 > b2 && b6 > b4 && b8 > b6
}

/** Same length, same values, same order. */
export function sameTrace(actual: readonly number[], expected: readonly number[]): boolean {
  return (
    actual.length === expected.length &&
    actual.every((value, index) => value === expected[index])
  )
}
