import { describe, expect, it } from 'vitest'
import { sceneCases } from './cases.mjs'

describe('lab scene cases', () => {
  it('carry a spec field that no case reads yet', () => {
    const spec = { scene: 'logo', entry: 'gpu', steps: [], engines: ['native'], recordedSince: 'a new field' }
    const [kase] = sceneCases([spec])
    expect(kase).toMatchObject({ name: 'scene/logo', engines: ['native'], recordedSince: 'a new field' })
  })
})
