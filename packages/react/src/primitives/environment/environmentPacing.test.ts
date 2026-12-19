import { describe, expect, it } from 'vitest'
import { LIVE_BAKE_GPU_SHARE, LIVE_BAKE_GPU_WINDOW_MS, fullGpuBudget, gpuBudgetAt, gpuBudgetStart, nextBakeTime, spendGpu, type GpuBudget } from './environmentPacing'

function bakesInOneSecond(frameHz: number, maxBakesPerSecond: number): number {
  let due = -Infinity
  let bakes = 0
  for (let frame = 0; frame < frameHz; frame++) {
    const now = (frame * 1000) / frameHz
    if (now < due) continue
    bakes++
    due = nextBakeTime(now, due, maxBakesPerSecond)
  }
  return bakes
}

describe('live bake pacing', () => {
  it('gives the asked rate on a canvas whose frame interval does not divide it', () => {
    expect(bakesInOneSecond(60, 20)).toBe(20)
    expect(bakesInOneSecond(120, 30)).toBe(30)
    expect(bakesInOneSecond(60, 45)).toBe(45)
  })

  it('starts again from now after a deadline missed by a whole interval', () => {
    expect(nextBakeTime(1000, 100, 20)).toBe(1050)
    expect(nextBakeTime(120, 100, 20)).toBe(150)
  })
})

interface LiveBakeRun {
  readonly bakes: number
  readonly gpuShare: number
}

const BURST_MS = LIVE_BAKE_GPU_SHARE * LIVE_BAKE_GPU_WINDOW_MS

function liveBakes(bakeGpuMs: number, frameMs: number, heardAfterMs: number, seconds: number): LiveBakeRun {
  const end = seconds * 1000
  let gpuFree = 0
  let busy = 0
  let bakes = 0
  let budget: GpuBudget = fullGpuBudget(0)
  let lastGpuMs: number | null = null
  const unheard: { heard: number; charged: number }[] = []
  for (let now = 0; now < end; now += frameMs) {
    for (let first = unheard[0]; first !== undefined && first.heard <= now; first = unheard[0]) {
      unheard.shift()
      lastGpuMs = bakeGpuMs
      budget = spendGpu(budget, first.heard, bakeGpuMs - first.charged)
    }
    const waitsForFirstTime = unheard.length > 0 && lastGpuMs === null
    if (waitsForFirstTime || now < gpuBudgetStart(budget)) continue
    const charged = lastGpuMs ?? 0
    budget = spendGpu(budget, now, charged)
    const gpuStart = Math.max(now, gpuFree)
    gpuFree = gpuStart + bakeGpuMs
    busy += Math.max(0, Math.min(gpuFree, end) - gpuStart)
    bakes += 1
    unheard.push({ heard: gpuFree + heardAfterMs, charged })
  }
  return { bakes, gpuShare: busy / end }
}

describe('live bake GPU budget', () => {
  it('leaves live bakes a third of the GPU, plus one burst and one bake, whatever one bake costs', () => {
    expect(liveBakes(1200, 1000 / 60, 3, 60).gpuShare).toBeLessThanOrEqual(LIVE_BAKE_GPU_SHARE + (BURST_MS + 1200) / 60_000)
    expect(liveBakes(7, 1000 / 60, 20, 10).gpuShare).toBeLessThanOrEqual(LIVE_BAKE_GPU_SHARE + (BURST_MS + 7) / 10_000)
    expect(liveBakes(30, 1000 / 120, 2, 10).gpuShare).toBeLessThanOrEqual(LIVE_BAKE_GPU_SHARE + (BURST_MS + 30) / 10_000)
  })

  it('bakes as often as a third of the GPU pays for, not once per bake and its rest, when a bake costs a little over a third of a frame', () => {
    const { bakes } = liveBakes(6, 1000 / 60, 2, 10)
    expect(bakes).toBeGreaterThanOrEqual(Math.floor((10_000 * LIVE_BAKE_GPU_SHARE) / 6))
    expect(bakes).toBeLessThanOrEqual(Math.ceil((10_000 * LIVE_BAKE_GPU_SHARE + BURST_MS) / 6) + 1)
  })

  it("bakes on every frame but the one before the first bake's time arrives while each bake is cheap, though the page hears it finished a frame late", () => {
    expect(liveBakes(0.1, 1000 / 60, 20, 2).bakes).toBe(119)
  })

  it('refills at the share of wall time up to one burst, and waits out an overdraft at that share', () => {
    expect(gpuBudgetAt(fullGpuBudget(0), 60_000).creditMs).toBe(BURST_MS)
    const overdrawn = spendGpu(fullGpuBudget(0), 0, BURST_MS + 10)
    expect(gpuBudgetStart(overdrawn)).toBeCloseTo(10 / LIVE_BAKE_GPU_SHARE, 9)
    expect(gpuBudgetStart(spendGpu(overdrawn, 5, -10))).toBe(5)
  })
})
