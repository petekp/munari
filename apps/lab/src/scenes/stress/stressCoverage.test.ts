import { describe, expect, it } from 'vitest'
import { STRESS_COVERAGE, STRESS_ENTRIES, STRESS_SECTION_IDS, type StressEntry } from './stressCoverage'
import { STRESS_SECTIONS } from './stressSections'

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

  it('runs a section for every section the map names, once each', () => {
    expect(STRESS_SECTIONS.map((section) => section.id).sort()).toEqual([...STRESS_SECTION_IDS].sort())
  })
})
