// Deliberate-fault tests for 120 Hz presentation stats, paired block
// comparison, independent-clock input schedule, and workload roster discovery.

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DEMOS } from '../../apps/lab/src/components/sceneCatalog'
import { finishes } from '../../registry/finishes/finishes'
import {
  HZ_120_BUDGET_MS,
  comparePairedBlocks,
  createClockedInputSchedule,
  evaluate120HzRun,
  summarizeIntervals,
} from './stats.mjs'
import { checkLedgerCoverage, discoverWorkloadRoster } from './roster.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')

function goodRecords(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    inputAgeMs: 4.0,
    freshnessAgeMs: 4.0,
    firstResponseExtraFrames: 0,
    representedInputId: i,
    latestEligibleInputId: i,
  }))
}

describe('perf-120hz stats', () => {
  it('returns invalid when required evidence is missing or malformed', () => {
    expect(evaluate120HzRun({ deltas: [8] }).verdict).toBe('invalid')
    const steady = Array.from({ length: 20 }, () => 8.2)
    expect(evaluate120HzRun({ deltas: steady, frameRecords: goodRecords(15) }).verdict).toBe('invalid')
    expect(evaluate120HzRun({ deltas: steady.slice(0, 5), actualRefreshMs: HZ_120_BUDGET_MS, frameRecords: goodRecords(10) }).verdict).toBe('invalid')
    expect(evaluate120HzRun({ deltas: [8.2, 8.2, 8.2, 8.2, 8.2, 0, ...steady], actualRefreshMs: HZ_120_BUDGET_MS, frameRecords: goodRecords(25) }).verdict).toBe('invalid')
    expect(evaluate120HzRun({ deltas: steady, actualRefreshMs: 1000 / 60, frameRecords: goodRecords(15) }).verdict).toBe('invalid')
    expect(evaluate120HzRun({ deltas: Array.from({ length: 20 }, () => 8.6), actualRefreshMs: 8.6, frameRecords: goodRecords(15) }).verdict).toBe('invalid')
    const dupIds = goodRecords(15).map((r, i) => ({ ...r, frameId: i === 2 ? 1 : i }))
    expect(evaluate120HzRun({ deltas: steady, actualRefreshMs: HZ_120_BUDGET_MS, frameRecords: dupIds }).verdict).toBe('invalid')
    expect(evaluate120HzRun({ deltas: steady, actualRefreshMs: HZ_120_BUDGET_MS, targetMs: 1000 / 60, frameRecords: goodRecords(15) }).verdict).toBe('invalid')
    expect(evaluate120HzRun({ deltas: steady, actualRefreshMs: HZ_120_BUDGET_MS, frameRecords: goodRecords(15), untimed: 1 }).verdict).toBe('invalid')
    expect(evaluate120HzRun({ deltas: steady, actualRefreshMs: HZ_120_BUDGET_MS, frameRecords: goodRecords(15), missingFrames: -1 }).verdict).toBe('invalid')
    expect(evaluate120HzRun({ deltas: steady, actualRefreshMs: HZ_120_BUDGET_MS, frameRecords: goodRecords(15), maxInputAgeMs: Number.NaN }).verdict).toBe('invalid')
    const badRecords = goodRecords(15).map((r, i) => (i === 2 ? { ...r, inputAgeMs: Number.NaN } : r))
    expect(evaluate120HzRun({ deltas: steady, actualRefreshMs: HZ_120_BUDGET_MS, frameRecords: badRecords }).verdict).toBe('invalid')
    const nullRecords = goodRecords(15).map((r, i) => (i === 2 ? { ...r, freshnessAgeMs: null } : r))
    expect(evaluate120HzRun({ deltas: steady, actualRefreshMs: HZ_120_BUDGET_MS, frameRecords: nullRecords }).verdict).toBe('invalid')
  })

  it('passes only when motion, interaction, and freshness all have valid passing evidence', () => {
    const deltas = Array.from({ length: 25 }, () => 8.2)
    const result = evaluate120HzRun({
      deltas,
      actualRefreshMs: HZ_120_BUDGET_MS,
      frameRecords: goodRecords(20),
    })
    expect(result.verdict).toBe('pass')
    expect(result.interaction.ok).toBe(true)
    expect(result.freshness.ok).toBe(true)
    expect(result.motion?.samples).toBe(20)
  })

  it('fails steady 60 Hz, empirical exceedance tails, and estimates multi-refresh stalls', () => {
    const steady60 = Array.from({ length: 30 }, () => 1000 / 60)
    const r60 = evaluate120HzRun({
      deltas: steady60,
      actualRefreshMs: HZ_120_BUDGET_MS,
      frameRecords: goodRecords(25),
    })
    expect(r60.verdict).toBe('fail')
    expect(r60.motion?.longIntervalPct).toBe(100)

    const tail = [...Array.from({ length: 5 }, () => 8.0), ...Array.from({ length: 59 }, () => 8.0), 12.0]
    const rTail = evaluate120HzRun({
      deltas: tail,
      actualRefreshMs: HZ_120_BUDGET_MS,
      frameRecords: goodRecords(60),
    })
    expect(rTail.verdict).toBe('fail')
    expect(rTail.motion?.exceedancePct).toBeGreaterThan(1)

    const stall = [...Array.from({ length: 5 }, () => 8.0), ...Array.from({ length: 20 }, () => 8.2), 100.0]
    const summary = summarizeIntervals(stall, { targetMs: HZ_120_BUDGET_MS, warmupCount: 5, allowZeroDeltas: false })
    expect(summary?.steady?.estimatedLostRefreshes).toBeGreaterThanOrEqual(10)
    expect(summary?.warmupMax).toBe(8.0)
  })

  it('fails delayed pose, extra first-response frame, stale input ID, and stale freshness independently', () => {
    const deltas = Array.from({ length: 25 }, () => 8.2)

    const latePose = goodRecords(20).map((r, i) => (i === 5 ? { ...r, inputAgeMs: 16.6 } : r))
    const rPose = evaluate120HzRun({ deltas, actualRefreshMs: HZ_120_BUDGET_MS, frameRecords: latePose })
    expect(rPose.verdict).toBe('fail')
    expect(rPose.interaction.inputViolations).toBe(1)

    const lateFirst = goodRecords(20).map((r, i) => (i === 3 ? { ...r, firstResponseExtraFrames: 1 } : r))
    const rFirst = evaluate120HzRun({ deltas, actualRefreshMs: HZ_120_BUDGET_MS, frameRecords: lateFirst })
    expect(rFirst.verdict).toBe('fail')
    expect(rFirst.interaction.firstResponseViolations).toBe(1)

    const oldInputId = goodRecords(20).map((r, i) => (i === 4 ? { ...r, representedInputId: 3, latestEligibleInputId: 4 } : r))
    const rId = evaluate120HzRun({ deltas, actualRefreshMs: HZ_120_BUDGET_MS, frameRecords: oldInputId })
    expect(rId.verdict).toBe('fail')
    expect(rId.interaction.staleInputIdViolations).toBe(1)

    const staleTex = goodRecords(20).map((r, i) => (i === 7 ? { ...r, freshnessAgeMs: 180.0 } : r))
    const rFresh = evaluate120HzRun({ deltas, actualRefreshMs: HZ_120_BUDGET_MS, frameRecords: staleTex })
    expect(rFresh.verdict).toBe('fail')
    expect(rFresh.interaction.ok).toBe(true)
    expect(rFresh.freshness.violations).toBe(1)
  })

  it('distinguishes regressed, within-noise, inconclusive, zero-variance, and midpoint medians', () => {
    const base = [4.0, 4.1, 3.9, 4.05, 3.95, 4.02]
    const regressed = base.map((v, i) => v + 0.6 + (i % 2 === 0 ? 0.02 : -0.02))
    const noisy = base.map((v, i) => v + (i % 2 === 0 ? 0.05 : -0.05))
    expect(comparePairedBlocks(base, regressed).verdict).toBe('regressed')
    expect(comparePairedBlocks(base, noisy).verdict).toBe('within-noise')
    expect(comparePairedBlocks([4, 4], [4, 8]).verdict).toBe('inconclusive')
    expect(comparePairedBlocks([4, 4], [5, 5])).toMatchObject({ verdict: 'regressed', zeroVariance: true })
    expect(comparePairedBlocks([1, 1], [0, 2]).medianDeltaMs).toBe(0)
    expect(comparePairedBlocks(base, [4.0]).verdict).toBe('invalid')
  })

  it('enforces unique scheduled slots and monotonic actual timestamps', () => {
    const schedule = createClockedInputSchedule({ durationMs: 24, intervalMs: 8 })
    expect(schedule.timestamps).toEqual([0, 8, 16, 24])
    schedule.recordDispatch(0, 0.5)
    schedule.recordDispatch(8, 17.0)
    expect(() => schedule.recordDispatch(8, 18.0)).toThrow(/duplicate/)
    expect(() => schedule.recordDispatch(10, 18.0)).toThrow(/scheduled slot/)
    expect(() => schedule.recordDispatch(16, 16.0)).toThrow(/monotonic/)
    schedule.recordDispatch(16, 17.5)
    const summary = schedule.summary()
    expect(summary).toMatchObject({ scheduled: 4, dispatched: 3, skipped: 1, lateDispatches: 1, complete: false })
  })
})

describe('perf-120hz roster', () => {
  it('matches exact exported DEMOS and finishes and catches omissions in every category', () => {
    const roster = discoverWorkloadRoster(repoRoot)
    const expectedDemos = DEMOS.map((d) => d.id).sort()
    const expectedFinishes = Object.keys(finishes).sort()
    expect(roster.demos).toEqual(expectedDemos)
    expect(roster.finishes).toEqual(expectedFinishes)
    expect(roster.materials.length).toBe(14)

    const full = [
      ...roster.demos.map((id) => ({ kind: 'demo' as const, id })),
      ...roster.materials.map((m) => ({ kind: 'material' as const, id: m.name })),
      ...roster.finishes.map((id) => ({ kind: 'finish' as const, id })),
    ]
    expect(checkLedgerCoverage(roster, full).ok).toBe(true)

    expect(checkLedgerCoverage(roster, full.filter((e) => !(e.kind === 'demo' && e.id === expectedDemos[0]))).missingDemos).toEqual([expectedDemos[0]])
    expect(checkLedgerCoverage(roster, full.filter((e) => !(e.kind === 'material' && e.id === roster.materials[0]?.name))).missingMaterials).toEqual([roster.materials[0]?.name])
    expect(checkLedgerCoverage(roster, full.filter((e) => !(e.kind === 'finish' && e.id === expectedFinishes[0]))).missingFinishes).toEqual([expectedFinishes[0]])
  })
})
