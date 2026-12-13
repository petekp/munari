// Lift latency probe — how long a lift takes from the request to the scene,
// with an animation in the Surface's content and with none.
//
// The law under test: a snapDOM capture waits for every pending pause and
// play in its subtree to land before it reads the DOM (decisions.md #66). A
// lift pauses running animations with the pause pending, and a capture copy
// of a paused animation gets a pending pause too, so a snapDOM lift of
// animated content can start its capture one frame later, and must cost at
// most that one frame over the same lift with no animation. An
// html-in-canvas lift reads no DOM pose and waits for nothing. Since
// 2aa9610e (2026-12-10) no probe timed a lift, so that frame was a claim.
//
// Method: one browser per device scale. Each page is the handoff fixture
// (../handoff-fidelity/handoffFixture.tsx) with its sliding bar, on one entry
// and one engine. In one page load the probe lifts and lands the form
// LL_PAIRS times with the bar sliding and as often with its animation removed
// (`handoffFixture.animate`), alternating which arm goes first in each pair.
// A lift is timed inside the page, from the frame callback that requests it to
// the first frame callback that sees the fixture's presentation report
// 'scene', in animation frames and in ms. Both bindings report the scene after
// the frame that first draws it. The first pair warms the pipelines and is
// reported apart. The run fails when the median of the paired differences
// (animated minus none) is more than one frame on any entry, engine and scale.
//
// Limits: headless Chrome on one machine; the report is a callback, not a
// displayed frame; the fixture is one small form, so a capture's own cost
// grows with real content while the wait for the pause does not. The bound
// is #66's one frame on every row, so a row that pays no frame today, such
// as the root snapDOM lift (measured 2026-12-12), can regress by one frame
// and still pass.
//
//   STRICT_CAPABILITY=1 npm run probe:lift-latency
//   LL_PAIRS=8 LL_ENTRIES=gpu,root LL_ENGINES=native,snapdom LL_DENSITIES=1,2 LL_OUT=<file.json>
//   LL_FAULT=<name>  serves a fault from sourcePatches.mjs; passes only if a row
//                    of the fault's engine fails and every other row passes

import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { createServer } from 'vite'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { handoffFixturePlugin } from '../handoff-fidelity/fixturePlugin.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
const list = (name, fallback) => (process.env[name] ?? fallback).split(',').map(value => value.trim()).filter(Boolean)
const PAIRS = Number(process.env.LL_PAIRS ?? '8')
const ENTRIES = list('LL_ENTRIES', 'gpu,root')
const ENGINES = list('LL_ENGINES', 'native,snapdom')
const DENSITIES = list('LL_DENSITIES', '1,2').map(Number)
// decisions.md #66: the capture starts on the next frame.
const MOST_FRAMES_ANIMATION_COSTS = 1
// Frames between a presentation change and the next request, so a landing's
// release and any capture it owes finish before the next lift is timed.
const SETTLE_FRAMES = 30
const WAIT_MS = 20_000
const strict = process.env.STRICT_CAPABILITY === '1'
const fault = process.env.LL_FAULT || null
if (fault && !Object.hasOwn(faults, fault)) throw new Error(`Unknown fault ${fault}; known: ${Object.keys(faults).join(', ')}`)
assert.ok(Number.isInteger(PAIRS) && PAIRS >= 3, 'LL_PAIRS must be an integer of at least 3: one warm pair and two measured')

const median = values => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

// Runs in the page. Requests from a frame callback and counts frame callbacks until the report.
function timeCrossing(inScene) {
  const fixture = window.handoffFixture
  const want = inScene ? 'scene' : 'page'
  return new Promise((resolve, reject) => requestAnimationFrame(() => {
    const started = performance.now()
    let frames = 0
    fixture.request(inScene)
    const watch = () => {
      frames++
      if (fixture.presentations.at(-1) === want) resolve({ frames, ms: performance.now() - started })
      else if (performance.now() - started > 15_000) reject(new Error(`No ${want} report within 15 s`))
      else requestAnimationFrame(watch)
    }
    requestAnimationFrame(watch)
  }))
}

const settle = page => page.evaluate(count => new Promise(resolve => {
  let left = count
  const tick = () => (--left <= 0 ? resolve() : requestAnimationFrame(tick))
  requestAnimationFrame(tick)
}), SETTLE_FRAMES)

async function liftOnce(page, animated) {
  await page.evaluate(on => window.handoffFixture.animate(on), animated)
  await settle(page)
  const lift = await page.evaluate(timeCrossing, true)
  await settle(page)
  await page.evaluate(timeCrossing, false)
  await settle(page)
  return lift
}

async function measure(browser, base, entry, engine) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  try {
    await page.goto(`${base}__handoff-fidelity.html?entry=${entry}&motion=1${engine === 'snapdom' ? '&engine=snapdom' : ''}`, { waitUntil: 'load' })
    if (engine === 'native' && strict) assert.equal(await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype), true, 'STRICT_CAPABILITY=1 requires html-in-canvas')
    await page.waitForFunction(() => document.querySelector('#motion span') && window.handoffFixture, { timeout: WAIT_MS })
    await settle(page)
    const pairs = []
    for (let pair = 0; pair < PAIRS; pair++) {
      const animatedFirst = pair % 2 === 0
      const first = await liftOnce(page, animatedFirst)
      const second = await liftOnce(page, !animatedFirst)
      pairs.push(animatedFirst ? { animated: first, none: second } : { animated: second, none: first })
    }
    assert.deepEqual(errors, [], `${entry} ${engine}: the page threw`)
    return pairs
  } finally {
    await page.close()
  }
}

function summarize(pairs) {
  const [warm, ...measured] = pairs
  const of = (arm, unit) => measured.map(pair => pair[arm][unit])
  const differences = unit => measured.map(pair => pair.animated[unit] - pair.none[unit])
  return {
    warm,
    animated: { frames: median(of('animated', 'frames')), ms: median(of('animated', 'ms')) },
    none: { frames: median(of('none', 'frames')), ms: median(of('none', 'ms')) },
    animatedMinusNone: {
      frames: median(differences('frames')), framesRange: [Math.min(...differences('frames')), Math.max(...differences('frames'))],
      ms: median(differences('ms')), msRange: [Math.min(...differences('ms')), Math.max(...differences('ms'))],
    },
    pairs: measured,
  }
}

const server = await createServer({ root: path.join(ROOT, 'apps', 'lab'), logLevel: 'warn', server: { port: 0, hmr: false }, plugins: [handoffFixturePlugin, sourcePatchPlugin('lift-latency', sourcePatches, () => ({ fault }))] })
await server.listen()
const base = server.resolvedUrls?.local[0]
assert.ok(base, 'Vite did not start')
const rows = []
try {
  for (const density of DENSITIES) {
    const browser = await launchChrome({
      executablePath: requireChrome(), headless: true, defaultViewport: null,
      args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', `--force-device-scale-factor=${density}`, '--window-size=800,600',
        '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', ...(process.env.CI ? ['--no-sandbox'] : [])],
    })
    try {
      const version = await browser.version()
      for (const entry of ENTRIES) for (const engine of ENGINES) {
        const summary = summarize(await measure(browser, base, entry, engine))
        const within = summary.animatedMinusNone.frames <= MOST_FRAMES_ANIMATION_COSTS
        rows.push({ entry, engine, density, browser: version, within, ...summary })
        const { animated, none, animatedMinusNone: d } = summary
        console.log(`[lift-latency] ${entry} ${engine} dpr${density}: animated ${animated.frames} frames / ${animated.ms.toFixed(1)} ms, none ${none.frames} / ${none.ms.toFixed(1)} ms; animated minus none ${d.frames} frames (${d.framesRange.join(' to ')}), ${d.ms.toFixed(1)} ms (${d.msRange.map(value => value.toFixed(1)).join(' to ')})${within ? '' : ` — over ${MOST_FRAMES_ANIMATION_COSTS} frame`}`)
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}

if (process.env.LL_OUT) writeFileSync(process.env.LL_OUT, JSON.stringify({ fault, pairs: PAIRS, rows }, null, 2))
assert.ok(rows.length > 0, 'No entry and engine was measured')
if (fault) {
  const { engine } = faults[fault]
  const caught = rows.some(row => row.engine === engine && !row.within) && rows.every(row => row.engine === engine || row.within)
  console.log(`[lift-latency] fault ${fault}: ${caught ? `${rows.filter(row => !row.within).length} ${engine} rows failed and every other row passed` : 'not shown caught'}`)
  process.exitCode = caught ? 0 : 1
} else {
  process.exitCode = rows.every(row => row.within) ? 0 : 1
}
