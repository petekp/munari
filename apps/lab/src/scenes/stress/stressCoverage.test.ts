import { describe, expect, it } from 'vitest'
import { STRESS_COVERAGE, STRESS_ENTRIES, type StressEntry } from './stressCoverage'

const ENTRIES = {
  root: () => import('@petepetrash/munari'),
  advanced: () => import('@petepetrash/munari/advanced'),
  gpu: () => import('@petepetrash/munari/gpu'),
  snapdom: () => import('@petepetrash/munari/snapdom'),
} satisfies Record<StressEntry, () => Promise<object>>

function listedNames(entry: StressEntry): string[] {
  const called = Object.values(STRESS_COVERAGE.called[entry]).flat()
  const kernel = entry === 'advanced' ? Object.values(STRESS_COVERAGE.kernel).flat() : []
  return [...called, ...kernel, ...Object.keys(STRESS_COVERAGE.uncovered[entry])]
}

describe('stress coverage map', () => {
  for (const entry of STRESS_ENTRIES) {
    it(`names every runtime export of the ${entry} entry and nothing else`, async () => {
      const exported = Object.keys(await ENTRIES[entry]()).sort()
      const listed = listedNames(entry)
      const kernelAlsoCalled = entry === 'advanced'
        ? new Set(Object.values(STRESS_COVERAGE.called.advanced).flat())
        : new Set<string>()
      const unique = [...new Set(listed)].sort()
      expect(unique).toEqual(exported)
      const repeated = listed.filter((name, index) => listed.indexOf(name) !== index && !kernelAlsoCalled.has(name))
      expect(repeated).toEqual([])
    })
  }
})
