import { describe, expect, it } from 'vitest'
import { frameGapAround, sampleProblems, storageProblems, summarize, type UploadReading } from './uploadStall.ts'

const upload = (over: Partial<UploadReading> = {}): UploadReading => ({ start: 0, ms: 1, width: 1200, height: 800, willReadFrequently: true, ...over })

describe('summarize', () => {
  it('takes the nearest-rank p95 and the middle pair for an even count', () => {
    const values = Array.from({ length: 40 }, (_, i) => i + 1)
    expect(summarize(values)).toEqual({ n: 40, median: 20.5, p95: 38, max: 40 })
  })

  it('reports one outlier in twenty as the p95 and leaves the median alone', () => {
    const values = [...Array.from({ length: 19 }, () => 2), 500]
    expect(summarize(values)).toEqual({ n: 20, median: 2, p95: 2, max: 500 })
    expect(summarize([...values, 400])?.p95).toBe(400)
  })

  it('has nothing to say about no values', () => {
    expect(summarize([])).toBeNull()
  })
})

describe('frameGapAround', () => {
  const frames = [0, 16, 32, 48, 64]

  it('reads a long interval that holds the upload', () => {
    expect(frameGapAround([0, 16, 316, 332, 348], 20)).toBe(300)
  })

  it('reads a long interval right after the upload', () => {
    expect(frameGapAround([0, 16, 32, 332, 348], 20)).toBe(300)
  })

  it('ignores a long interval two frames later', () => {
    expect(frameGapAround([0, 16, 32, 48, 348], 20)).toBe(16)
  })

  it('has no reading without frames on both sides', () => {
    expect(frameGapAround(frames, -1)).toBeNull()
    expect(frameGapAround(frames, 50)).toBeNull()
  })
})

describe('storageProblems', () => {
  it('passes an arm whose every canvas has its storage', () => {
    expect(storageProblems('cpu', [upload(), upload()])).toEqual([])
    expect(storageProblems('gpu', [upload({ willReadFrequently: false })])).toEqual([])
  })

  it('fails an arm where the forced storage did not apply to some canvas', () => {
    expect(storageProblems('gpu', [upload({ willReadFrequently: false }), upload()])).toEqual([
      'gpu: 1 of 2 uploads came from a canvas whose willReadFrequently is not false, so the forced storage did not apply',
    ])
  })

  it('fails an arm whose storage could not be read', () => {
    expect(storageProblems('cpu', [upload({ willReadFrequently: null })])).toHaveLength(1)
  })

  it('fails an arm that timed nothing', () => {
    expect(storageProblems('gpu', [])).toEqual(['gpu: no capture canvas upload was timed'])
  })
})

describe('sampleProblems', () => {
  it('names each size below the minimum, including a size never uploaded', () => {
    const uploads = [upload(), upload(), upload({ width: 600, height: 400 })]
    expect(sampleProblems('cpu', uploads, ['1200x800', '600x400', '300x200'], 2)).toEqual([
      'cpu: 1 uploads at 600x400, fewer than 2',
      'cpu: 0 uploads at 300x200, fewer than 2',
    ])
  })

  it('passes sizes that reach the minimum', () => {
    expect(sampleProblems('gpu', [upload(), upload()], ['1200x800'], 2)).toEqual([])
  })
})
