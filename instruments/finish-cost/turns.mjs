// Turns — draws several copies of a page in one page load, one copy in each
// animation frame, and reads each copy's GPU time.
//
// The law: a group runs through every order of the copies, so each copy follows
// each other copy about equally often. A copy's GPU time depends on what the GPU did
// just before, and blocks of 30 to 80 frames per copy could not tell a card
// 10 % larger from the same card (M2, 2026-12-26).
//
// A group starts after the page has waited for the last one's times, and its
// first frames cost more. While they counted, the copy that drew them looked
// 3 to 7 % dearer than the same build in another copy (M5, 2026-12-26). So
// each group opens with WARM_LAPS laps of the copies that are not counted.
//
// `installTurns` runs in the page that holds the copies, each an iframe named
// after its arm with passTimer.mjs installed.

export function installTurns(arms) {
  const WARM_LAPS = 3
  const windows = Object.fromEntries(arms.map((arm) => [arm, document.querySelector(`iframe[name="${arm}"]`).contentWindow]))
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))
  const orders = (list) => (list.length < 2 ? [list] : list.flatMap((arm, i) => orders(list.toSpliced(i, 1)).map((rest) => [arm, ...rest])))
  const everyOrder = orders(arms)
  const read = () => Object.fromEntries(arms.map((arm) => [arm, { ...windows[arm].passTimer }]))

  /** Resolves once every copy has drawn and timed `count` more frames than in `before`. */
  async function drawn(before, count) {
    while (arms.some((arm) => windows[arm].passTimer.pending > 0 || windows[arm].passTimer.frames < before[arm].frames + count)) await nextFrame()
    return read()
  }

  async function drawInTurn(order, turn) {
    for (const arm of order) {
      windows[arm].finishCost.draw(turn)
      // fixed-wait: one copy draws in each animation frame
      await nextFrame()
    }
  }

  window.turns = {
    async drawAll(turn) {
      const before = read()
      for (const arm of arms) windows[arm].finishCost.draw(turn)
      await drawn(before, 1)
    },
    /** The GPU time and render passes of each copy's frame, over one group that starts at order `start`. */
    async group(start) {
      const before = read()
      const count = everyOrder.length
      for (const arm of arms) windows[arm].passTimer.paused = true
      for (let lap = 0; lap < WARM_LAPS; lap++) await drawInTurn(everyOrder[start % count], 0)
      for (const arm of arms) windows[arm].passTimer.paused = false
      for (let turn = 0; turn < count; turn++) {
        // Orders side by side in the list begin with the same copy, and 7 shares no factor with 24.
        await drawInTurn(everyOrder[(turn * 7 + start) % count], turn / count)
      }
      const after = await drawn(before, count)
      return Object.fromEntries(arms.map((arm) => {
        const frames = after[arm].frames - before[arm].frames
        return [arm, {
          frames,
          asked: count,
          isTimed: after[arm].timed && after[arm].untimed === before[arm].untimed,
          ms: (after[arm].passMs - before[arm].passMs) / frames,
          passes: (after[arm].passes - before[arm].passes) / frames,
        }]
      }))
    },
  }
}
