import { it, expect } from 'vitest'
import { paintFillsStore } from './surfaceSourceTexture'

it('presents a paint only when it fills the store as cut now, at the density asked for', () => {
  const paint = { frame: { sourceId: 1, generation: 1 }, paintedSize: [200, 100], anchors: { status: 'measured', boxes: {} }, storeSize: [200, 100], boxStore: [200, 100], changesDuringPaint: 0, read: 1, readAt: null } as const
  expect(paintFillsStore(paint, [1, 1], { width: 200, height: 100 })).toBe(true)
  expect(paintFillsStore(paint, [1, 1], { width: 216, height: 116 })).toBe(false)
  expect(paintFillsStore(paint, [2, 2], { width: 200, height: 100 })).toBe(false)
  expect(paintFillsStore(null, [1, 1], { width: 200, height: 100 })).toBe(false)
})
