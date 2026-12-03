interface Sample {
  readonly at: number
  readonly scrollTop: number
  readonly videos: Readonly<Record<string, readonly [presentedFrames: number, visibilityVisit: number]>>
}

const WINDOW_MS = 120

export function summarizeSwipeMedia(samples: readonly Sample[], start: number, end: number) {
  const windows = new Map<number, { first: Sample; last: Sample }>()
  for (const sample of samples) {
    if (sample.at < start || sample.at > end) continue
    const index = Math.floor((sample.at - start) / WINDOW_MS)
    const window = windows.get(index)
    if (window) window.last = sample
    else windows.set(index, { first: sample, last: sample })
  }

  let observedMotionWindows = 0
  let eligibleMotionWindows = 0
  let concurrentWindows = 0
  let concurrentObservationMs = 0
  const concurrentRows = new Set<number>()
  for (const { first, last } of windows.values()) {
    if (first.scrollTop === last.scrollTop) continue
    observedMotionWindows++
    const eligible = Object.keys(first.videos).filter(row => {
      const before = first.videos[row]
      return before !== undefined && last.videos[row]?.[1] === before[1]
    })
    if (eligible.length < 2) continue
    eligibleMotionWindows++
    const advancing = eligible.filter(row => (last.videos[row]?.[0] ?? 0) > (first.videos[row]?.[0] ?? 0))
    if (advancing.length < 2) continue
    concurrentWindows++
    concurrentObservationMs += last.at - first.at
    for (const row of advancing) concurrentRows.add(Number(row))
  }
  return { observedMotionWindows, eligibleMotionWindows, concurrentWindows, concurrentObservationMs, concurrentRows: [...concurrentRows] }
}
