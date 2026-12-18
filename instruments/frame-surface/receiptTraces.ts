// Receipt traces — the frame-surface gate's checks of a receipt sequence's
// order and surface epochs, read off the evidence main.tsx assembles.

/** Two epochs per surface: the pair either side of a handoff shares one,
 *  and every later surface's epoch is higher than the one it replaced. */
export function epochsFreshPerHandoff(epochs: readonly number[]): boolean {
  return (
    epochs.length === 7 &&
    epochs[0]! > 0 &&
    epochs[0] === epochs[1] &&
    epochs[2] === epochs[3] &&
    epochs[2]! > epochs[1]! &&
    epochs[4]! > epochs[3]! &&
    epochs[5]! > epochs[4]! &&
    epochs[6]! > epochs[5]!
  )
}

/** Same length, same values, same order. */
export function sameTrace(actual: readonly number[], expected: readonly number[]): boolean {
  return (
    actual.length === expected.length &&
    actual.every((value, index) => value === expected[index])
  )
}
