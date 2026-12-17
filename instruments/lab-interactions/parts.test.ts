import { describe, expect, it } from 'vitest'
import { faultGate } from './faults.mjs'
import { labParts, partOf } from './parts.mjs'

describe('lab-interactions parts', () => {
  it('puts every case in exactly one part', () => {
    for (const label of Object.values(labParts).flat()) expect(() => partOf(labParts, label)).not.toThrow()
  })

  it('puts every case a fault names in a part', () => {
    for (const { cases } of Object.values(faultGate.faults)) for (const label of cases) expect(() => partOf(labParts, label)).not.toThrow()
  })

  it('refuses a case in no part or in both', () => {
    expect(() => partOf({ flight: ['a'], rest: ['b'] }, 'c')).toThrow(/no part/)
    expect(() => partOf({ flight: ['a'], rest: ['a'] }, 'a')).toThrow(/parts flight and rest/)
    expect(partOf({ flight: ['a'], rest: ['b'] }, 'b')).toBe('rest')
  })
})
