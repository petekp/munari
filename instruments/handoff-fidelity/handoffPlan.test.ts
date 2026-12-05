import { describe, expect, it } from 'vitest'
import { IncompleteScreencastError } from '../screencastCoverage.ts'
import { planHandoffs, type HandoffReading } from './handoffPlan.ts'

const frames = (rows: readonly (readonly [number | null, number, number])[]): HandoffReading[] =>
  rows.map(([pageFrame, held, change]) => ({ pageFrame, hold: [held, change] as const }))

describe('planHandoffs', () => {
  it('compares the last page frame before each hold change with the frames after it', () => {
    const readings = frames([[1, 0, 0], [2, 0, 0], [3, 1, 1], [4, 1, 1], [5, 1, 1], [6, 0, 2], [7, 0, 2], [8, 0, 2]])
    expect(planHandoffs(readings, 2, 2)).toEqual([
      { firstChange: 1, change: 1, direction: 'page-to-scene', reference: 1, compared: [2, 3] },
      { firstChange: 2, change: 2, direction: 'scene-to-page', reference: 4, compared: [5, 6] },
    ])
  })

  it('reads one image per page frame when the recorder repeats a frame', () => {
    const readings = frames([[1, 0, 0], [1, 0, 0], [2, 1, 1], [2, 1, 1], [3, 1, 1]])
    expect(planHandoffs(readings, 1, 2)).toEqual([{ firstChange: 1, change: 1, direction: 'page-to-scene', reference: 0, compared: [2, 4] }])
  })

  it('refuses a hold change that lands after a skipped page frame', () => {
    const readings = frames([[1, 0, 0], [3, 1, 1], [4, 1, 1]])
    expect(() => planHandoffs(readings, 1, 1)).toThrow(IncompleteScreencastError)
  })

  it('refuses a window with a skipped page frame', () => {
    const readings = frames([[1, 0, 0], [2, 1, 1], [4, 1, 1]])
    expect(() => planHandoffs(readings, 1, 2)).toThrow(IncompleteScreencastError)
  })

  it('judges hold changes that land in one page frame as one handoff', () => {
    const readings = frames([[1, 0, 0], [2, 2, 2], [3, 2, 2]])
    expect(planHandoffs(readings, 2, 2)).toEqual([{ firstChange: 1, change: 2, direction: 'page-to-scene', reference: 0, compared: [1, 2] }])
  })

  it('refuses hold changes it cannot place across a skipped page frame', () => {
    const readings = frames([[1, 0, 0], [3, 0, 2], [4, 0, 2]])
    expect(() => planHandoffs(readings, 2, 1)).toThrow(IncompleteScreencastError)
  })

  it('refuses a recording that ends inside the window', () => {
    const readings = frames([[1, 0, 0], [2, 1, 1]])
    expect(() => planHandoffs(readings, 1, 2)).toThrow(IncompleteScreencastError)
  })

  it('refuses a recording that shows fewer hold changes than the page made', () => {
    const readings = frames([[1, 0, 0], [2, 1, 1], [3, 1, 1]])
    expect(() => planHandoffs(readings, 2, 1)).toThrow(IncompleteScreencastError)
  })

  it('shortens a window that the next hold change cuts', () => {
    const readings = frames([[1, 0, 0], [2, 1, 1], [3, 0, 2], [4, 0, 2]])
    expect(planHandoffs(readings, 2, 2)).toEqual([
      { firstChange: 1, change: 1, direction: 'page-to-scene', reference: 0, compared: [1] },
      { firstChange: 2, change: 2, direction: 'scene-to-page', reference: 1, compared: [2, 3] },
    ])
  })

  it('refuses an unreadable image after the recording starts', () => {
    const readings = frames([[1, 0, 0], [null, 0, 0], [2, 1, 1]])
    expect(() => planHandoffs(readings, 1, 1)).toThrow(IncompleteScreencastError)
  })
})
