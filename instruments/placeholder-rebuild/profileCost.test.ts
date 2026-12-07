import { describe, expect, it } from 'vitest'
import { busyTime, bytesUnder, timeUnder, type CpuProfile, type HeapProfileNode } from './profileCost.ts'

const frame = (id: number, functionName: string, children: number[] = []) => ({ id, callFrame: { functionName }, children })

const profile: CpuProfile = {
  nodes: [frame(1, '(root)', [2, 3, 6]), frame(2, '(idle)'), frame(3, 'placeholderCopy', [4]), frame(4, 'snapshotPageContent', [5]), frame(5, 'cloneNode'), frame(6, 'render')],
  startTime: 0,
  endTime: 10_000,
  samples: [2, 3, 4, 5, 6, 2],
  timeDeltas: [0, 1000, 1000, 1000, 1000, 1000],
}
const rebuild = (name: string) => name === 'placeholderCopy' || name === 'snapshotPageContent'

describe('timeUnder', () => {
  it('counts each sample once when named frames nest, and lets the last sample run to the end', () => {
    expect(timeUnder(profile, rebuild)).toBe(3)
    expect(timeUnder(profile, (name) => name === '(idle)')).toBe(6)
  })

  it('counts nothing for a name on no stack', () => {
    expect(timeUnder(profile, (name) => name === 'matchMotion')).toBe(0)
  })
})

describe('busyTime', () => {
  it('counts every sample that is not idle', () => {
    expect(busyTime(profile)).toBe(4)
  })
})

describe('bytesUnder', () => {
  const node = (functionName: string, selfSize: number, children: HeapProfileNode[] = []): HeapProfileNode => ({ callFrame: { functionName }, selfSize, children })
  const head = node('(root)', 0, [node('placeholderCopy', 100, [node('snapshotPageContent', 400, [node('get outerHTML', 2000)])]), node('render', 50)])

  it('counts the bytes under the outermost named frame once', () => {
    expect(bytesUnder(head, rebuild)).toBe(2500)
  })

  it('counts nothing outside a named frame', () => {
    expect(bytesUnder(head, (name) => name === 'matchMotion')).toBe(0)
  })
})
