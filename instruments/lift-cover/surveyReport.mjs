// lift-cover survey report — the per-case totals probe:lift-cover prints after MODE=survey,
// with the share of loads that showed each case and its 95 % Wilson interval.

import assert from 'node:assert/strict'
import { COVER_CASES, caseTotals } from './coverCases.ts'

export function reportSurvey({ loads, scenes, binding }) {
  const silent = [...new Set(loads.filter((l) => l.frames === 0).map((l) => `${l.scene} ${l.engine}`))]
  if (silent.length) console.log(`No ${binding === 'root' ? 'R3F' : '/gpu'} submissions recorded: ${silent.join(', ')}`)
  const recorded = loads.filter((l) => l.frames > 0)
  assert(recorded.length > 0, 'The recorder saw no submissions in any scene')
  // Wilson score interval, 95 %, for the share of loads that show a case.
  const wilson = (k, n) => {
    const z = 1.96
    const p = k / n
    const centre = (p + (z * z) / (2 * n)) / (1 + (z * z) / n)
    const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n)
    return `${(100 * Math.max(0, centre - half)).toFixed(0)}–${(100 * Math.min(1, centre + half)).toFixed(0)} %`
  }
  console.log('\nPer case, over all recorded loads: loads showing it (95 % interval) / episodes / submissions / longest shown')
  for (const c of COVER_CASES) {
    const showing = recorded.filter((l) => l.episodes.some((e) => e.caseId === c))
    const totals = caseTotals(recorded.flatMap((l) => l.episodes))[c]
    const mine = recorded.flatMap((l) => l.episodes.filter((x) => x.caseId === c).map((x) => ({ ...x, scene: l.scene, engine: l.engine })))
    const longest = Math.max(0, ...mine.map((e) => e.shownMs))
    console.log(`  ${c}: ${showing.length}/${recorded.length} loads (${wilson(showing.length, recorded.length)}), ${totals.episodes} episodes, ${totals.frames} submissions, longest ${longest.toFixed(0)} ms`)
    const pairs = new Map()
    for (const e of mine) {
      const key = `${e.scene} ${e.engine}: ${e.hiddenLabel} under ${e.coverLabel}`
      const seen = pairs.get(key) ?? { episodes: 0, ms: 0 }
      pairs.set(key, { episodes: seen.episodes + 1, ms: Math.max(seen.ms, e.shownMs) })
    }
    for (const [key, { episodes, ms }] of pairs) console.log(`    ${key}: ${episodes} episodes, longest ${ms.toFixed(0)} ms`)
  }
  const unranked = new Map()
  for (const l of recorded) for (const pair of l.unranked) unranked.set(`${l.scene} ${l.engine}: ${pair}`, (unranked.get(`${l.scene} ${l.engine}: ${pair}`) ?? 0) + 1)
  console.log(`\nUnranked covers (a page-held Surface ties a cover's resting order): ${unranked.size ? '' : 'none'}`)
  for (const [key, count] of unranked) console.log(`  ${key}: ${count} submissions`)
  console.log('\nScenes whose page boxes overlap:')
  for (const scene of scenes) {
    const pairs = new Set(loads.filter((l) => l.scene === scene).flatMap((l) => l.overlaps))
    if (pairs.size) console.log(`  ${scene}: ${[...pairs].slice(0, 6).join('; ')}${pairs.size > 6 ? ` and ${pairs.size - 6} more` : ''}`)
  }
}
