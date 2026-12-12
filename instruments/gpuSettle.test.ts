import { describe, expect, it } from 'vitest'
import { FRAME_STEP_CEILING_MS } from '@munari/core'
import { settleCanvas, untilCanvas, untilFrameAfter } from './gpuSettle.mjs'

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

function canvasDrawingEvery(pausesPerFrame: number, frames: number) {
  let wall = 0
  let pauses = 0
  const stats = { renderCount: 1, workClaims: 1, elapsedMs: 0 }
  return {
    now: () => wall,
    read: async () => ({ ...stats }),
    pause: async () => {
      wall += 1000
      pauses += 1
      if (stats.workClaims === 0 || pauses % pausesPerFrame !== 0) return
      stats.renderCount += 1
      stats.elapsedMs += FRAME_STEP_CEILING_MS
      if (stats.renderCount > frames) stats.workClaims = 0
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

  it('rejects a loop that keeps drawing two frames a second within 60 frames', async () => {
    const canvas = canvasDrawing(Number.MAX_SAFE_INTEGER, 500)
    await expect(settleCanvas({ ...canvas, label: 'fade', budgetMs: 6000 })).rejects.toThrow(/did not settle within 6000 ms of canvas clock \(renders 61 -> 62, 1 work claims, 61 frames, 6100 ms canvas clock, 30500 ms wall\)/)
  })

  it('lets a renderer that keeps drawing finish however long past 30 s of wall clock it takes', async () => {
    const canvas = canvasDrawing(25, 2000)
    const settled = await settleCanvas({ ...canvas, label: 'veil', budgetMs: 6000 })
    expect(settled.renders).toBe(25)
    expect(settled.wallMs).toBeGreaterThan(30_000)
    expect(settled.longestGapMs).toBeLessThanOrEqual(2000)
  })

  it('waits up to 30 s for each next frame of a renderer that is still drawing', async () => {
    const canvas = canvasDrawingEvery(30, 3)
    const settled = await settleCanvas({ ...canvas, label: 'sparse', budgetMs: 6000 })
    expect(settled.renders).toBe(3)
    expect(settled.longestGapMs).toBe(30_000)
  })

  it('rejects a renderer whose frames come more than 30 s apart', async () => {
    const canvas = canvasDrawingEvery(32, 3)
    await expect(settleCanvas({ ...canvas, label: 'sparse', budgetMs: 6000 })).rejects.toThrow(/sparse drew no frame for 31000 ms before it settled/)
  })

  it('rejects a renderer that draws nothing for more than 30 s between two frames', async () => {
    const canvas = canvasDrawing(3, 40_000)
    await expect(settleCanvas({ ...canvas, label: 'frozen', budgetMs: 6000 })).rejects.toThrow(/frozen drew no frame for 40000 ms before it settled/)
  })

  it('rejects a page that stops answering reads', async () => {
    let wall = 0
    let reads = 0
    const settle = settleCanvas({
      read: () => {
        reads += 1
        if (reads < 3) return Promise.resolve({ renderCount: 1, workClaims: 1, elapsedMs: 0 })
        wall = 30_000
        return new Promise(() => {})
      },
      pause: async () => {},
      now: () => wall,
      deadline: () => ({ promise: new Promise((resolve) => setTimeout(resolve, 0)), cancel: () => {} }),
      label: 'unanswered',
      budgetMs: 6000,
    })
    await expect(settle).rejects.toThrow(/unanswered drew no frame for 30000 ms before it settled \(the page did not answer\)/)
  })

  it('rejects a work claim that never draws a frame', async () => {
    const canvas = canvasDrawing(0, 1000, true)
    await expect(settleCanvas({ ...canvas, label: 'stall', budgetMs: 6000 })).rejects.toThrow(/stall drew no frame for 31000 ms before it settled \(renders 1 -> 1, 1 work claims, 0 frames, 0 ms canvas clock, 31000 ms wall\)/)
  })

  it('rejects a canvas that stops drawing partway through its animation', async () => {
    const canvas = canvasDrawing(4, 200)
    const read = canvas.read
    const stalled = { ...canvas, read: async () => ({ ...(await read()), workClaims: 1 }) }
    await expect(settleCanvas({ ...stalled, label: 'halted', budgetMs: 6000 })).rejects.toThrow(/halted drew no frame for 30200 ms before it settled/)
  })

  it('does not count a canvas with a frame pending as settled', async () => {
    let wall = 0
    let pauses = 0
    const stats = { renderCount: 5, workClaims: 0, elapsedMs: 0, framePending: true }
    const settled = await settleCanvas({
      read: async () => ({ ...stats }),
      pause: async () => {
        wall += 300
        pauses += 1
        if (pauses === 4) Object.assign(stats, { renderCount: 6, elapsedMs: 100, framePending: false })
      },
      now: () => wall,
      label: 'paced',
      budgetMs: 6000,
    })
    expect(settled.renders).toBe(1)
  })

  it('waits for the first frame of a request that schedules it after a pause', async () => {
    const canvas = lensCanvas({ schedulesAfterPauses: 2, framesQueued: 2 })
    const settled = await settleCanvas({ ...canvas, label: 'fade', budgetMs: 6000 })
    expect(canvas.lens.framesDrawn).toBe(2)
    expect(settled.renders).toBe(2)
  })

  it('rejects a request that draws no frame', async () => {
    const canvas = lensCanvas({ schedulesAfterPauses: 0, framesQueued: 0 })
    await expect(settleCanvas({ ...canvas, label: 'fade', budgetMs: 6000 })).rejects.toThrow(/fade drew no frame for 31000 ms before it settled/)
  })

  it('rejects a request the page does not answer', async () => {
    const canvas = lensCanvas({ schedulesAfterPauses: 0, framesQueued: 1 })
    const settle = settleCanvas({
      ...canvas,
      request: () => new Promise<void>(() => {}),
      deadline: () => ({ promise: new Promise((resolve) => setTimeout(resolve, 0)), cancel: () => {} }),
      label: 'hung',
      budgetMs: 6000,
    })
    await expect(settle).rejects.toThrow(/hung drew no frame for \d+ ms before it settled \(the page did not answer\)/)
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
    await expect(settle).rejects.toThrow(/unborn drew no frame for 31000 ms before it settled/)
  })
})

describe('untilCanvas', () => {
  it('waits for a condition however long a slow renderer takes on the wall clock', async () => {
    const canvas = canvasDrawing(25, 2000)
    const reached = await untilCanvas({
      ...canvas,
      check: async () => (await canvas.read()).renderCount > 20,
      label: 'delete',
      budgetMs: 6000,
    })
    expect(reached.wallMs).toBeGreaterThan(30_000)
  })

  it('returns a condition that already holds without waiting a frame', async () => {
    const canvas = canvasDrawing(25, 2000)
    let pauses = 0
    const reached = await untilCanvas({
      ...canvas,
      pause: async () => { pauses++; await canvas.pause() },
      check: async () => 'held',
      label: 'held',
      budgetMs: 6000,
    })
    expect({ value: reached.value, pauses }).toEqual({ value: 'held', pauses: 0 })
  })

  it('rejects a condition the canvas stops drawing toward', async () => {
    const canvas = canvasDrawing(3, 200)
    await expect(untilCanvas({ ...canvas, check: async () => false, label: 'stopped', budgetMs: 6000 })).rejects.toThrow(/stopped drew no frame for 30200 ms before its condition held/)
  })

  it('rejects a condition a canvas that keeps drawing never meets', async () => {
    const canvas = canvasDrawing(Number.MAX_SAFE_INTEGER, 16)
    await expect(untilCanvas({ ...canvas, check: async () => false, label: 'loop', budgetMs: 6000 })).rejects.toThrow(/loop did not meet its condition within 6000 ms of canvas clock/)
  })

  it('rejects a page that stops answering the condition', async () => {
    const canvas = canvasDrawing(Number.MAX_SAFE_INTEGER, 16)
    const settle = untilCanvas({
      ...canvas,
      check: () => new Promise<boolean>(() => {}),
      deadline: () => ({ promise: new Promise((resolve) => setTimeout(resolve, 0)), cancel: () => {} }),
      label: 'hung',
      budgetMs: 6000,
    })
    await expect(settle).rejects.toThrow(/hung drew no frame for \d+ ms before its condition held \(the page did not answer\)/)
  })
})

function lensCanvas({ schedulesAfterPauses, framesQueued }: { schedulesAfterPauses: number; framesQueued: number }) {
  let wall = 0
  let pauses = 0
  let left = 0
  const stats = { renderCount: 7, workClaims: 0, elapsedMs: 0, framePending: false }
  const lens = { framesDrawn: 0 }
  const schedule = () => {
    left = framesQueued
    stats.framePending = true
  }
  return {
    lens,
    now: () => wall,
    read: async () => ({ ...stats }),
    request: async () => {
      if (schedulesAfterPauses === 0) schedule()
    },
    check: async () => stats.workClaims === 0,
    pause: async () => {
      wall += 1000
      pauses += 1
      if (schedulesAfterPauses > 0 && pauses === schedulesAfterPauses) return schedule()
      if (left === 0) return
      left -= 1
      lens.framesDrawn += 1
      stats.renderCount += 1
      stats.elapsedMs += 16
      stats.framePending = left > 0
    },
  }
}

describe('untilFrameAfter', () => {
  it('waits for the first frame of a request that schedules it later, though the condition holds before it', async () => {
    const canvas = lensCanvas({ schedulesAfterPauses: 1, framesQueued: 1 })
    const waited = await untilFrameAfter({ ...canvas, label: 'focus', budgetMs: 6000 })
    expect(waited.value).toBe(true)
    expect(canvas.lens.framesDrawn).toBe(1)
    expect(waited.renders).toBe(1)
  })

  it('waits until no frame the request queued is pending', async () => {
    const canvas = lensCanvas({ schedulesAfterPauses: 0, framesQueued: 3 })
    const waited = await untilFrameAfter({ ...canvas, label: 'focus', budgetMs: 6000 })
    expect(canvas.lens.framesDrawn).toBe(3)
    expect(waited.renders).toBe(3)
  })

  it('rejects a page that does not answer the read before the request', async () => {
    const canvas = lensCanvas({ schedulesAfterPauses: 0, framesQueued: 1 })
    const waited = untilFrameAfter({
      ...canvas,
      read: () => new Promise<undefined>(() => {}),
      deadline: () => ({ promise: new Promise((resolve) => setTimeout(resolve, 0)), cancel: () => {} }),
      label: 'unanswered',
      budgetMs: 6000,
    })
    await expect(waited).rejects.toThrow(/unanswered drew no frame for \d+ ms before its condition held \(the page did not answer\)/)
  })

  it('rejects a request that draws no frame', async () => {
    const canvas = lensCanvas({ schedulesAfterPauses: 0, framesQueued: 0 })
    const idle = { ...canvas, request: async () => {} }
    await expect(untilFrameAfter({ ...idle, label: 'focus', budgetMs: 6000 })).rejects.toThrow(/focus drew no frame for 31000 ms before its condition held \(renders 7 -> 7, 0 work claims, 0 frames/)
  })
})
