import { expect, it } from 'vitest'
import { checkMaterialSweep } from './materialSweep'

it('rejects timing evidence for a missing material, unobserved GPU work or an unread timestamp pair', () => {
  const sweep = {
    mode: 'opaque', visible: ['title', 'button'], accepted: ['title', 'button'], errors: [],
    stayedVisible: true, quiet: true, fallback: false, stampSupport: true,
    work: { draws: 4, paints: 0, uploads: 0 }, idle: { draws: 0 },
    gpu: { resolved: 4, values: [0.8, 1.2, 0.9, 1] },
  }
  expect(() => checkMaterialSweep(sweep)).not.toThrow()
  expect(() => checkMaterialSweep({ ...sweep, accepted: ['title'] })).toThrow(/Missing a visible/)
  expect(() => checkMaterialSweep({ ...sweep, gpu: { resolved: 2, values: [0.8, 1.2] } })).toThrow(/Incomplete GPU/)
  expect(() => checkMaterialSweep({ ...sweep, gpu: { resolved: 4, values: [0.8, 1.2] } })).toThrow(/Incomplete GPU/)
})
