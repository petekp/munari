import { describe, expect, it, vi } from 'vitest'
import { resolveEffects } from './effectList'

const shadow = { binding: 'gpu' }
const ring = { binding: 'gpu' }
const entry = (kind: { binding: string }, width = 1) => ({ kind, options: { width } })

describe('resolveEffects', () => {
  it('draws the last entry of a kind, in its own place', () => {
    const [first, over, last] = [entry(ring), entry(shadow), entry(ring, 8)]
    expect(resolveEffects([first, over, last], 'gpu', 'entry')).toEqual([over, last])
  })

  it('skips entries that are off', () => {
    const only = entry(shadow)
    expect(resolveEffects([false, null, undefined, only], 'gpu', 'entry')).toEqual([only])
  })

  it('draws the other effects beside one from another renderer, and reports that one once', () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    const only = entry(shadow)
    const list = [entry({ binding: 'three' }), only]
    expect(resolveEffects(list, 'gpu', 'entry')).toEqual([only])
    resolveEffects(list, 'gpu', 'entry')
    expect(report).toHaveBeenCalledTimes(1)
    report.mockRestore()
  })
})
