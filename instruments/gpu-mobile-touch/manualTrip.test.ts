import { expect, it } from 'vitest'
import { nextManualStage, type ManualStage } from './manualTrip'

it('keeps the last-card receipt through extra swipes and waits for a settled return', () => {
  let stage: ManualStage = 'tap'
  const observe = (state: Parameters<typeof nextManualStage>[1]) => {
    stage = nextManualStage(stage, state)
    return stage
  }

  expect(observe({ lastCardVisible: true })).toBe('tap')
  expect(observe({ checked: true })).toBe('last-card')
  expect(observe({ atTop: true, settled: true })).toBe('last-card')
  expect(observe({ lastCardVisible: true })).toBe('return')
  expect(observe({ atTop: true })).toBe('return')
  expect(observe({ lastCardVisible: true })).toBe('return')
  expect(observe({ atTop: true, settled: true })).toBe('finished')
})
