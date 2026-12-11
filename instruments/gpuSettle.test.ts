import { describe, expect, it } from 'vitest'
import { FRAME_STEP_CEILING_MS } from '@munari/core'
import { settleCanvas } from './gpuSettle.mjs'

function canvasDrawing(frames: number, frameWallMs: number, claimHeld = frames > 0) {
  let wall = 0
  let left = frames
  const stats = { renderCount: 1, workClaims: claimHeld ? 1 : 0, elapsedMs: 0 }
  return {
    now: () => wall,
    read: async () => ({ ...stats }),
    pause: async () => {
      wall += Math.max(frameWallMs, 200)
      if (left === 0) return
      const drawn = Math.min(left, Math.max(1, Math.floor(200 / frameWallMs)))
      left -= drawn
      stats.renderCount += drawn
      stats.elapsedMs += drawn * Math.min(frameWallMs, FRAME_STEP_CEILING_MS)
      if (left === 0) stats.workClaims = 0
    },
  }
}

describe('settleCanvas', () => {
  it('lets a slow renderer finish a short animation however long it takes on the wall clock', async () => {
    const canvas = canvasDrawing(12, 600)
    const settled = await settleCanvas({ ...canvas, label: 'fade', budgetMs: 6000 })
    expect(settled.renders).toBe(12)
    expect(settled.canvasMs).toBe(1200)
    expect(settled.wallMs).toBeGreaterThan(6000)
  })

  it('rejects a loop that keeps drawing, at a fast frame rate', async () => {
    const canvas = canvasDrawing(Number.MAX_SAFE_INTEGER, 16)
    await expect(settleCanvas({ ...canvas, label: 'fade', budgetMs: 6000 })).rejects.toThrow(/did not settle within 6000 ms of canvas clock/)
  })

  it('rejects a loop that keeps drawing on a renderer slower than the frame cap', async () => {
    const canvas = canvasDrawing(Number.MAX_SAFE_INTEGER, 150)
    await expect(settleCanvas({ ...canvas, label: 'fade', budgetMs: 6000 })).rejects.toThrow(/did not settle within 6000 ms of canvas clock/)
  })

  it('rejects a loop that keeps drawing too slowly to spend its canvas budget', async () => {
    const canvas = canvasDrawing(Number.MAX_SAFE_INTEGER, 600)
    await expect(settleCanvas({ ...canvas, label: 'fade', budgetMs: 6000 })).rejects.toThrow(/did not settle within 30000 ms wall/)
  })

  it('rejects a work claim that never draws a frame', async () => {
    const canvas = canvasDrawing(0, 1000, true)
    await expect(settleCanvas({ ...canvas, label: 'stall', budgetMs: 6000 })).rejects.toThrow(/did not settle within 30000 ms wall \(renders 1 -> 1, 0 frames, 0 ms canvas clock, 31000 ms wall\)/)
  })

  it('does not count a canvas that never drew as settled', async () => {
    const stats = { renderCount: 0, workClaims: 0, elapsedMs: 0 }
    let wall = 0
    const settle = settleCanvas({
      read: async () => stats,
      pause: async () => { wall += 1000 },
      now: () => wall,
      label: 'unborn',
      budgetMs: 6000,
    })
    await expect(settle).rejects.toThrow(/ms wall/)
  })
})
