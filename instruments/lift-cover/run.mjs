// probe:lift-cover — how often one Surface's color draw hides the page copy of a
// Surface stacked above it, across the lab scenes that draw through the /gpu entry.
//
// coverCases.ts states the three cases and why each is a fault; pageRecorder.mjs
// says what one instance is and what its stacking and coverage leave out. The
// R3F entry is not recorded.
//
// MODE=survey (default) loads each scene, waits for its entry, clicks each tab a
// scene offers, hovers and clicks each Surface, and scrolls. It reports, per scene,
// which page boxes overlap and the episodes of each case. It asserts only that the
// recorder saw submissions and the page did not throw; the counts are the result.
//
// MODE=fixture switches gpu-studio to its materials tab with the page-first entry,
// where Glass Refract sits over Backdrop Signal, and back. It passes only if every
// switch shows the served fault's case on that pair and no other case. Each load
// switches twice, cold then warm, unless the fault declares fewer switches. Without
// FAULT, or with a fault that names no case, no case may show: the page-first entry
// lets each card land on its own, which showed landed-first in 5 of 8 cold switches
// before the landing law (decisions.md #111). A fault or stress that declares
// waitOverMs needs Backdrop Signal's longest landing wait in each switch to reach it,
// in ms; one that declares waitUnderMs needs the law to have stopped withholding it
// before that far into the wait. One that declares minFrameMs needs its submissions
// at least that far apart at the median, and one that declares engines runs only on those. Every run checks that the card quad projects onto Backdrop Signal's
// page box within GEOMETRY_PX, and fails a page load whose page throws.
//
// Environment:
//   MODE=survey|fixture
//   SCENES=a,b        survey scenes, as the lab's scene query (default: every /gpu scene)
//   ENGINES=native,snapdom   capture engines (default both)
//   DPRS=2            device scales (default 2)
//   LOADS=3           page loads per scene, or per engine and scale in fixture mode
//   FAULT=<name>      fixture only; see sourcePatches.mjs
//   OUT=<file>        write every load's result as JSON

import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { COVER_CASES, caseTotals, coverEpisodes } from './coverCases.ts'
import { installLiftCoverRecorder } from './pageRecorder.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
const MODE = process.env.MODE ?? 'survey'
const fault = process.env.FAULT || null
if (fault && !Object.hasOwn(faults, fault)) throw new Error(`Unknown FAULT ${fault}; known: ${Object.keys(faults).join(', ')}`)
const spec = fault ? faults[fault] : null
if (fault && MODE !== 'fixture') throw new Error('FAULT runs in MODE=fixture')
const ENGINES = (process.env.ENGINES ?? 'native,snapdom').split(',')
const DPRS = (process.env.DPRS ?? '2').split(',').map(Number)
const LOADS = Number(process.env.LOADS ?? 3)
const SURVEY = [
  'home', 'flight', 'selection', 'tear-planner', 'candidates', 'refraction', 'frontier-prototype', 'finish-demo',
  'slider', 'fisheye', 'material-finishes', 'veil', 'distortion-wave',
  'gpu-studio&tab=flight', 'gpu-studio&tab=fisheye', 'gpu-studio&tab=genie',
  'gpu-studio&tab=materials&entry=together', 'gpu-studio&tab=materials&entry=page', 'gpu-studio&tab=materials&entry=previous',
]
const SCENES = process.env.SCENES ? process.env.SCENES.split(',') : SURVEY
const PAIR = { hidden: 'Glass Refract', cover: 'Backdrop Signal' }
// A settled match-dom card draws exactly on its page box; a projection that is off by
// more than a device pixel at DPR 1 would misplace every overlap this probe reports.
const GEOMETRY_PX = 1.5
// The late fault enters the glass 1.5 s after mount; the switch waits past that.
const SWITCH_MS = 3500
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const medianInterval = (times) => {
  const at = times.filter((t) => t !== undefined)
  const gaps = at.slice(1).map((t, i) => t - at[i]).sort((a, b) => a - b)
  return gaps[Math.floor(gaps.length / 2)] ?? 0
}

const server = await createServer({
  root: path.join(ROOT, 'apps/lab'),
  logLevel: 'error',
  server: { port: 0, host: '127.0.0.1' },
  plugins: [sourcePatchPlugin('lift-cover-patches', sourcePatches, () => ({ fault }))],
})
await server.listen()
const base = server.resolvedUrls.local[0]
const browser = await puppeteer.launch({
  executablePath: requireChrome(),
  headless: true,
  defaultViewport: null,
  args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--window-size=1400,1000'],
})

const costs = { lawMs: [], waits: [] }
const drain = async (page) => {
  const out = await readRecorder(page)
  costs.lawMs.push(...out.lawMs)
  costs.waits.push(...out.waits)
  return out
}
const readRecorder = (page) => page.evaluate(() => {
  const recorder = window.__liftCover
  globalThis.__liftCoverFlushWaits()
  const out = {
    frames: recorder.frame,
    times: recorder.times,
    endT: performance.now(),
    unranked: recorder.instances.filter((i) => i.above === null).map((i) => `${i.hiddenLabel} under ${i.coverLabel}`),
    instances: recorder.instances.splice(0),
    overlaps: [...recorder.overlaps],
    geometry: [...recorder.geometry.values()],
    lawMs: globalThis.__liftCoverLawMs.splice(0),
    waits: globalThis.__liftCoverWaits.splice(0),
  }
  recorder.frame = 0
  recorder.times = []
  recorder.overlaps.clear()
  return out
})

async function openPage(scene, engine, dpr) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.setViewport({ width: 1300, height: 900, deviceScaleFactor: dpr })
  const waitStall = spec?.waitStallMs ? { ms: spec.waitStallMs, label: PAIR.cover } : null
  const hold = spec?.hold ? { ...spec.hold, below: PAIR.cover } : null
  await page.evaluateOnNewDocument(installLiftCoverRecorder, hold, spec?.stall ?? null, waitStall)
  const query = `scene=${scene}${engine === 'snapdom' ? '&capture=snapdom' : ''}&bare`
  await page.goto(new URL(`/?${query}`, base).href, { waitUntil: 'load' })
  if (engine === 'native') {
    const capable = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)
    assert.equal(capable, true, 'The native engine needs html-in-canvas (CanvasDrawElement)')
  }
  return { page, errors }
}

async function exercise(page) {
  const tabs = await page.$$eval('[data-testid^="tab-"]', (els) => els.map((el) => el.getAttribute('data-testid')))
  for (const tab of [...tabs.slice(1), tabs[0]].filter(Boolean)) {
    await page.click(`[data-testid="${tab}"]`)
    await sleep(1200)
  }
  const boxes = await page.evaluate(() => [...window.__liftCover.boxes.values()].map(({ box }) => box))
  const centers = boxes
    .map(([l, t, r, b]) => [(l + r) / 2, (t + b) / 2])
    .filter(([x, y]) => x > 0 && y > 0 && x < 1300 && y < 900)
    .slice(0, 16)
  for (const [x, y] of centers) {
    await page.mouse.move(x, y, { steps: 4 })
    await sleep(200)
  }
  const url = page.url()
  for (const [x, y] of centers.slice(0, 8)) {
    await page.mouse.click(x, y)
    await sleep(700)
    if (page.url() !== url) break
  }
  if (page.url() === url) {
    await page.mouse.wheel({ deltaY: 400 })
    await sleep(700)
    await page.mouse.wheel({ deltaY: -400 })
    await sleep(700)
  }
}

const loads = []
const failures = []
try {
  for (const engine of ENGINES.filter((e) => !spec?.engines || spec.engines.includes(e))) {
    for (const dpr of DPRS) {
      if (MODE === 'survey') {
        for (const scene of SCENES) {
          for (let load = 0; load < LOADS; load++) {
            const { page, errors } = await openPage(scene, engine, dpr)
            await sleep(2500)
            await exercise(page)
            const result = await drain(page)
            const episodes = coverEpisodes(result.instances, result.times, result.endT)
            loads.push({ scene, engine, dpr, load, frames: result.frames, overlaps: result.overlaps, geometry: result.geometry, episodes, unranked: result.unranked, errors })
            const totals = caseTotals(episodes)
            console.log(`${scene} ${engine} dpr${dpr} #${load}: ${result.frames} submissions, ${result.overlaps.length} overlapping page-box pairs; ` +
              COVER_CASES.map((c) => `${c} ${totals[c].episodes}/${totals[c].frames}f`).join(', ') + `, unranked ${result.unranked.length}` + (errors.length ? `; ${errors.length} page errors` : ''))
            if (errors.length) failures.push(`${scene} ${engine} dpr${dpr} #${load}: the page threw: ${errors.join(' | ')}`)
            await page.close()
          }
        }
        continue
      }
      for (let load = 0; load < LOADS; load++) {
        const { page, errors } = await openPage('gpu-studio&tab=flight&entry=page', engine, dpr)
        await sleep(2500)
        await drain(page)
        const geometry = []
        for (let visit = 0; visit < (spec?.switches ?? 2); visit++) {
          await page.evaluate(() => globalThis.__liftCoverVisit())
          await page.click('[data-testid="tab-materials"]')
          await sleep(spec?.switchMs ?? SWITCH_MS)
          const result = await drain(page)
          geometry.push(...result.geometry)
          const pairEpisodes = coverEpisodes(result.instances, result.times, result.endT)
            .filter((e) => e.hiddenLabel.startsWith(PAIR.hidden) && e.coverLabel.startsWith(PAIR.cover))
          const totals = caseTotals(pairEpisodes)
          const label = `${fault ?? 'control'} ${engine} dpr${dpr} load ${load} switch ${visit}`
          loads.push({ label, frames: result.frames, episodes: pairEpisodes, waits: result.waits, errors })
          const pairWaits = result.waits.filter((w) => w.label.startsWith(PAIR.cover))
          const longestWait = Math.max(0, ...pairWaits.map((w) => w.ms))
          const longestHeld = Math.max(0, ...pairWaits.map((w) => w.heldMs))
          const frameMs = medianInterval(result.times)
          console.log(`${label}: ${result.frames} submissions, median ${frameMs.toFixed(0)} ms apart; ` + COVER_CASES.map((c) => `${c} ${totals[c].episodes}/${totals[c].frames}f`).join(', ') +
            `; ${PAIR.cover} waited at most ${longestWait.toFixed(0)} ms, withheld ${longestHeld.toFixed(0)} ms into it` + (errors.length ? `; ${errors.length} page errors` : ''))
          if (spec?.minFrameMs !== undefined && frameMs < spec.minFrameMs) failures.push(`${label}: submissions ran ${frameMs.toFixed(0)} ms apart, under the ${spec.minFrameMs} ms the stress needs`)
          if (result.frames === 0) failures.push(`${label}: the recorder saw no submissions`)
          const pairUnranked = result.unranked.filter((pair) => pair.startsWith(PAIR.hidden) && pair.includes(`under ${PAIR.cover}`))
          if (pairUnranked.length) failures.push(`${label}: ${pairUnranked.length} covers of the pair could not be ranked`)
          if (spec?.waitUnderMs !== undefined && longestHeld >= spec.waitUnderMs) failures.push(`${label}: the landing law still withheld ${PAIR.cover} ${longestHeld.toFixed(0)} ms into its wait, over ${spec.waitUnderMs} ms`)
          if (spec?.waitOverMs !== undefined && longestWait < spec.waitOverMs) failures.push(`${label}: the landing law withheld ${PAIR.cover} ${longestWait.toFixed(0)} ms, under ${spec.waitOverMs} ms`)
          if (spec?.heldOverMs !== undefined && longestHeld < spec.heldOverMs) failures.push(`${label}: the landing law withheld ${PAIR.cover} only ${longestHeld.toFixed(0)} ms into its wait, under ${spec.heldOverMs} ms`)
          const caseId = fault ? faults[fault].caseId : null
          if (caseId && totals[caseId].frames === 0) failures.push(`${label}: ${fault} did not show as ${caseId}`)
          const expected = caseId ? [caseId, ...(faults[fault].alsoShows ?? [])] : []
          for (const other of COVER_CASES.filter((c) => !expected.includes(c))) {
            if (totals[other].frames > 0) failures.push(`${label}: showed ${other}`)
          }
          await page.click('[data-testid="tab-flight"]')
          await sleep(1500)
          await drain(page)
        }
        if (errors.length) failures.push(`${engine} dpr${dpr} load ${load}: the page threw: ${errors.join(' | ')}`)
        const signal = geometry.filter((g) => g.label.startsWith(PAIR.cover)).map((g) => g.gap)
        if (signal.length === 0) failures.push(`${engine} dpr${dpr} load ${load}: ${PAIR.cover} never drew color`)
        else if (Math.min(...signal) > GEOMETRY_PX) failures.push(`${engine} dpr${dpr} load ${load}: the card quad misses ${PAIR.cover}'s page box by ${Math.min(...signal).toFixed(2)} px`)
        await page.close()
      }
    }
  }
} finally {
  await browser.close()
  await server.close()
}

if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify({ loads, costs }, null, 1))
const quantile = (values, q) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(q * values.length))] ?? 0
console.log(`\nLanding law: ${costs.lawMs.length} submissions with landings, p50 ${quantile(costs.lawMs, 0.5).toFixed(3)} ms, p99 ${quantile(costs.lawMs, 0.99).toFixed(3)} ms, max ${Math.max(0, ...costs.lawMs).toFixed(3)} ms`)
console.log(`Withheld Surfaces: ${costs.waits.length}; ${costs.waits.map((w) => `${w.label} ${w.ms.toFixed(0)} ms${w.open ? ' (open)' : ''}`).join(', ') || 'none'}`)
if (MODE === 'survey') {
  const silent = [...new Set(loads.filter((l) => l.frames === 0).map((l) => `${l.scene} ${l.engine}`))]
  if (silent.length) console.log(`No /gpu submissions recorded: ${silent.join(', ')}`)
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
  for (const scene of SCENES) {
    const pairs = new Set(loads.filter((l) => l.scene === scene).flatMap((l) => l.overlaps))
    if (pairs.size) console.log(`  ${scene}: ${[...pairs].slice(0, 6).join('; ')}${pairs.size > 6 ? ` and ${pairs.size - 6} more` : ''}`)
  }
}
if (failures.length) {
  console.error(`\nlift-cover FAILED:\n  ${failures.join('\n  ')}`)
  process.exit(1)
}
console.log(`\nlift-cover ${MODE}${fault ? ` ${fault}` : ''} passed`)
