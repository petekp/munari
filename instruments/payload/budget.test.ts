import { describe, expect, it } from 'vitest'
import { GROWTH_ALLOWANCE_BYTES, judgeSize, parseCeilings, parseGrowthLines, parseSavedSizes, savedSizesProblem } from './budget'

const none = new Map<string, number>()
const size = { entry: 'gpuSurface', load: 'loaded' as const, baseBytes: 86_000, ceilingBytes: 87_500, accepted: none }

describe('payload growth rule', () => {
  it('passes a growth of the allowance and fails one byte more', () => {
    expect(judgeSize({ ...size, measuredBytes: 86_000 + GROWTH_ALLOWANCE_BYTES })).toMatchObject({ growthBytes: GROWTH_ALLOWANCE_BYTES, failures: [] })
    expect(judgeSize({ ...size, measuredBytes: 86_001 + GROWTH_ALLOWANCE_BYTES }).failures).toEqual([
      `gpuSurface loaded grew ${GROWTH_ALLOWANCE_BYTES + 1} B over the base, more than the ${GROWTH_ALLOWANCE_BYTES} B allowed`,
    ])
  })

  it('passes any saving, however large', () => {
    expect(judgeSize({ ...size, measuredBytes: 40_000 }).failures).toEqual([])
  })

  it('lets a growth line raise the allowance of the size it names and no other', () => {
    const { accepted } = parseGrowthLines('payload-growth: gpuSurface loaded +900', ['gpuSurface'])
    expect(judgeSize({ ...size, accepted, measuredBytes: 86_900 }).failures).toEqual([])
    expect(judgeSize({ ...size, accepted, measuredBytes: 86_901 }).failures).toEqual(['gpuSurface loaded grew 901 B over the base, more than the 900 B allowed'])
    expect(judgeSize({ ...size, accepted, load: 'deferred', measuredBytes: 86_900 }).failures).toHaveLength(1)
  })

  it('never lowers the allowance with a line under it', () => {
    const { accepted } = parseGrowthLines('payload-growth: gpuSurface loaded +100', ['gpuSurface'])
    expect(judgeSize({ ...size, accepted, measuredBytes: 86_000 + GROWTH_ALLOWANCE_BYTES }).failures).toEqual([])
  })

  it('fails a size over its ceiling even when a line accepts the growth', () => {
    const { accepted } = parseGrowthLines('payload-growth: gpuSurface loaded +5000', ['gpuSurface'])
    expect(judgeSize({ ...size, accepted, measuredBytes: 87_501 }).failures).toEqual(['gpuSurface loaded measures 87501 B, over its ceiling of 87500 B'])
  })

  it('judges a size with no base by its ceiling alone', () => {
    expect(judgeSize({ ...size, baseBytes: null, measuredBytes: 87_500 })).toMatchObject({ growthBytes: null, failures: [] })
    expect(judgeSize({ ...size, baseBytes: null, measuredBytes: 87_501 }).failures).toHaveLength(1)
  })

  it('refuses a size that is not a whole number of bytes', () => {
    expect(() => judgeSize({ ...size, measuredBytes: Number.NaN })).toThrow(/gpuSurface loaded's measuredBytes/)
  })
})

describe('growth lines', () => {
  const names = ['gpuSurface', 'surface']

  it('reads lines anywhere in the messages and keeps the largest per size', () => {
    const { accepted, problems } = parseGrowthLines(
      'Split the pointer gate\n\npayload-growth: gpuSurface loaded +700\n---\nMore\n\n  payload-growth: gpuSurface loaded +900\npayload-growth: surface deferred +2000\n',
      names,
    )
    expect(problems).toEqual([])
    expect([...accepted]).toEqual([['gpuSurface loaded', 900], ['surface deferred', 2000]])
  })

  it('names a line for an entry that does not exist and accepts nothing for it', () => {
    const { accepted, problems } = parseGrowthLines('payload-growth: gpuSurfce loaded +900', names)
    expect(accepted.size).toBe(0)
    expect(problems).toEqual(['"payload-growth: gpuSurfce loaded +900" names gpuSurfce, which is no payload entry'])
  })

  it('names a line that does not parse in place of skipping it', () => {
    expect(parseGrowthLines('payload-growth: gpuSurface +900\npayload-growth: gpuSurface loaded 900\npayload-growth: gpuSurface total +9', names).problems).toHaveLength(3)
  })

  it('ignores a line that only mentions the key', () => {
    expect(parseGrowthLines('Explain the payload-growth: line in the README', names)).toEqual({ accepted: new Map(), problems: [] })
  })
})

describe('ceilings and saved sizes', () => {
  it('reads a loaded and a deferred ceiling for each entry and refuses an entry without one', () => {
    expect(parseCeilings('{"surface":{"loaded":570500,"deferred":34500}}')).toEqual({ surface: { loaded: 570_500, deferred: 34_500 } })
    expect(() => parseCeilings('{"surface":{"loaded":570500}}')).toThrow(/deferred size of whole bytes for surface/)
    expect(() => parseCeilings('{"surface":{"loaded":-1,"deferred":0}}')).toThrow(/loaded size of whole bytes for surface/)
  })

  const saved = parseSavedSizes(JSON.stringify({ commit: 'abc', platform: 'linux', node: '24.24.0', zlib: '1.4', sizes: { surface: { loaded: 1, deferred: 2 } } }))

  it('serves saved sizes for their own commit on the same Node major and platform', () => {
    expect(savedSizesProblem(saved, 'abc', '24.1.0', 'linux')).toBeNull()
  })

  it('refuses saved sizes for another commit, Node major or platform', () => {
    expect(savedSizesProblem(saved, 'def', '24.24.0', 'linux')).toMatch(/belong to abc, not def/)
    expect(savedSizesProblem(saved, 'abc', '25.0.0', 'linux')).toMatch(/Node 24\.24\.0/)
    expect(savedSizesProblem(saved, 'abc', '24.24.0', 'darwin')).toMatch(/measured on linux/)
  })

  it('refuses a saved sizes file without its commit or with no sizes', () => {
    expect(() => parseSavedSizes('{"platform":"linux","node":"24","zlib":"1","sizes":{"surface":{"loaded":1,"deferred":2}}}')).toThrow(/no commit/)
    expect(() => parseSavedSizes('{"commit":"abc","platform":"linux","node":"24","zlib":"1"}')).toThrow(/not an object of entries/)
    expect(() => parseSavedSizes('{"commit":"abc","platform":"linux","node":"24","zlib":"1","sizes":{}}')).toThrow(/hold no entry/)
  })
})
