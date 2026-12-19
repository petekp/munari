import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { faultGate } from './faults.mjs'
import { labCases, labParts, partOf } from './parts.mjs'

describe('lab-interactions parts', () => {
  it('puts every case in exactly one part', () => {
    for (const label of [...labCases, ...Object.values(labParts).flat()]) expect(() => partOf(labParts, label)).not.toThrow()
  })

  it('puts every case a fault names in a part', () => {
    for (const { cases } of Object.values(faultGate.faults)) for (const label of cases) expect(() => partOf(labParts, label)).not.toThrow()
  })

  it('refuses a case in no part or in both', () => {
    expect(() => partOf({ flight: ['a'], rest: ['b'] }, 'c')).toThrow(/no part/)
    expect(() => partOf({ flight: ['a'], rest: ['a'] }, 'a')).toThrow(/listed 2 times, in flight, rest/)
    expect(() => partOf({ flight: ['a'], rest: ['b', 'b'] }, 'b')).toThrow(/listed 2 times, in rest, rest/)
    expect(partOf({ flight: ['a'], rest: ['b'] }, 'b')).toBe('rest')
  })

  it('runs each part in exactly one CI step', () => {
    const workflow = readFileSync(new URL('../../.github/workflows/gates-and-faults.yml', import.meta.url), 'utf8')
    const scheduled = [...workflow.matchAll(/^\s*LAB_PART:\s*(\S+)\s*$/gm)].map((match) => match[1]).sort()
    expect(scheduled).toEqual(Object.keys(labParts).sort())
  })
})
