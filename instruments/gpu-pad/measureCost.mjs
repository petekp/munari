// Chrome measurement cost probe — what `measureSurfaceChrome` costs per call,
// and what reading running animations adds to it.
//
// The cost under test: a Surface measures its chrome once on each new paint
// (decisions.md #97). While an animation or transition runs on the chain's
// shadow or outline, the measurement also reads its keyframes and easing so
// the pad covers the whole motion, and where the shadow reads a custom
// property it samples the transition of that property once per animation.
//
// Method: one page load, cross-origin isolated so the timer steps by 5 µs.
// CM_ROUNDS rounds; each round measures every arm (`measureFixture.ts`) in
// an order that rotates by one each round, three ways:
// - warm: CM_CALLS calls in one task, style clean after the first, so the
//   result is the measurement alone;
// - first: the first call after every transition restarts, summed over
//   CM_RESTARTS restarts, which includes the custom arm's one-off sampling;
// - frame: one call as the first thing in each of CM_FRAMES animation
//   frames, while every arm's transition runs, so it pays the style recalc
//   the frame would pay later.
// The page first waits for the reach `measureSurfaceChrome` loads on demand,
// and prints how long that took from its first measurement.
// Each arm's cost is its difference from the plain card in the same round.
// The probe prints each difference's median over rounds with a 95%
// bootstrap interval of that median, and each arm's outset, which must cover
// its motion: 120 px for the linear and custom arms, and past 120 px for the
// overshooting one.
//
// Limits: one machine; Chrome's own style recalc for the animations is in
// the frame figures of every arm, plain included, so the frame difference is
// the measurement's share only; a page with many more elements recalculates
// more per seek; the per-frame cost of a Surface is this figure times the
// Surfaces that receive a new paint in that frame.
//
//   npm run probe:chrome-measure-cost
//   CM_ROUNDS=12 CM_CALLS=400 CM_RESTARTS=60 CM_FRAMES=60

import assert from 'node:assert/strict'
import { MEASURE_PAGE, openPadPage } from './padPage.mjs'

const ROUNDS = Number(process.env.CM_ROUNDS ?? 12)
const CALLS = Number(process.env.CM_CALLS ?? 400)
const RESTARTS = Number(process.env.CM_RESTARTS ?? 60)
const FRAMES = Number(process.env.CM_FRAMES ?? 60)
const BOOTSTRAP = 4000

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length / 2
  return sorted.length % 2 ? sorted[Math.floor(mid)] : (sorted[mid - 1] + sorted[mid]) / 2
}

// A seeded generator, so a rerun of the same samples prints the same interval.
function random(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function medianInterval(values) {
  const next = random(1)
  const medians = []
  for (let i = 0; i < BOOTSTRAP; i++) medians.push(median(values.map(() => values[Math.floor(next() * values.length)])))
  medians.sort((a, b) => a - b)
  return [medians[Math.floor(0.025 * BOOTSTRAP)], medians[Math.floor(0.975 * BOOTSTRAP)]]
}

const { server, origin, browser } = await openPadPage('chrome-measure-cost')
try {
  const page = await browser.newPage()
  await page.goto(`${origin}${MEASURE_PAGE}`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.chromeMeasure !== undefined, { timeout: 30_000 })
  assert.ok(await page.evaluate(() => window.chromeMeasure.isolated), 'the measurement page is not cross-origin isolated, so its timer steps by 100 µs')
  const arms = await page.evaluate(() => window.chromeMeasure.arms)
  const load = await page.evaluate(() => window.chromeMeasure.reachLoaded())
  const samples = Object.fromEntries(['warm', 'first', 'frame'].map((kind) => [kind, Object.fromEntries(arms.map((arm) => [arm, []]))]))
  await page.evaluate(() => window.chromeMeasure.restart())
  const outsets = await page.evaluate(() => Object.fromEntries(window.chromeMeasure.arms.map((arm) => [arm, window.chromeMeasure.outset(arm)])))
  for (let round = 0; round < ROUNDS; round++) {
    const order = arms.map((_, i) => arms[(i + round) % arms.length])
    for (const arm of order) {
      samples.first[arm].push(await page.evaluate((arm, n) => window.chromeMeasure.timeFirst(arm, n), arm, RESTARTS))
      samples.warm[arm].push(await page.evaluate((arm, n) => window.chromeMeasure.timeCalls(arm, n), arm, CALLS))
      samples.frame[arm].push(await page.evaluate((arm, n) => window.chromeMeasure.timeFrames(arm, n), arm, FRAMES))
    }
  }
  const lines = []
  for (const kind of ['warm', 'first', 'frame']) {
    lines.push(`${kind}: plain ${median(samples[kind].plain).toFixed(2)} µs per call`)
    for (const arm of arms.filter((arm) => arm !== 'plain')) {
      const differences = samples[kind][arm].map((value, i) => value - samples[kind].plain[i])
      const [low, high] = medianInterval(differences)
      lines.push(`  ${arm}: +${median(differences).toFixed(2)} µs (95% interval ${low.toFixed(2)} to ${high.toFixed(2)})`)
    }
  }
  console.log(`[chrome-measure-cost] the reach loaded ${load.ms.toFixed(1)} ms and ${load.frames} frames after the first measurement; ${ROUNDS} rounds; outsets: ${arms.map((arm) => `${arm} ${outsets[arm]} px`).join(', ')}\n${lines.join('\n')}`)
  const short = ['transition', 'custom'].filter((arm) => outsets[arm] < 120)
  if (outsets.overshoot <= 120) short.push('overshoot')
  assert.deepEqual(short, [], `the outset does not cover the motion of: ${short.join(', ')}`)
} finally {
  await browser.close()
  await server.close()
}
