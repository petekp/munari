import { expect, it } from 'vitest'
import { summarizeSwipeMedia } from './mediaConcurrency'

it('requires real frame-counter increases in the same moving window', () => {
  const start = { at: 0, scrollTop: 0, videos: { '0': [20, 1], '1': [32, 1] } as const }
  const paused = { ...start, at: 90, scrollTop: 30 }
  const playing = { ...paused, videos: { '0': [21, 1], '1': [34, 1] } as const }
  expect(summarizeSwipeMedia([start, paused], 0, 100)).toMatchObject({ eligibleMotionWindows: 1, concurrentWindows: 0 })
  expect(summarizeSwipeMedia([start, playing], 0, 100)).toMatchObject({
    concurrentWindows: 1, concurrentObservationMs: 90, concurrentRows: [0, 1],
  })
  expect(summarizeSwipeMedia([start, { ...playing, scrollTop: 0 }], 0, 100).concurrentWindows).toBe(0)
})

it('refuses counters from a different visibility visit or separate windows', () => {
  const first = { at: 0, scrollTop: 0, videos: { '0': [7, 1], '1': [20, 1] } as const }
  const firstWindow = { at: 90, scrollTop: 30, videos: { '0': [8, 1], '1': [21, 2] } as const }
  const secondStart = { ...firstWindow, at: 120, scrollTop: 40 }
  const secondEnd = { at: 210, scrollTop: 70, videos: { '0': [8, 1], '1': [22, 2] } as const }
  const result = summarizeSwipeMedia([first, firstWindow, secondStart, secondEnd], 0, 240)
  expect(result).toMatchObject({ observedMotionWindows: 2, eligibleMotionWindows: 1, concurrentWindows: 0 })
})
