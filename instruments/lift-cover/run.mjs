// probe:lift-cover — how often one Surface's color draw hides the page copy of a
// Surface stacked above it, across the lab scenes that draw through the /gpu entry.
//
// coverCases.ts states the three cases and why each is a fault; pageRecorder.mjs
// says what one instance is and what its stacking and coverage leave out.
// BINDING=root records the R3F entry's draws instead, through rootRecorder.mjs. Its
// survey loads the root lab scenes; its fixture loads root-fixture/, two overlapping
// Surfaces that lift in one commit, and fails a switch in which Back Card's color hid
// Front Card's page copy before Front Card landed (decisions.md #111). Each root fixture
// run first checks that a lifted Surface removed from React leaves no pixels on the
// canvas (removedSurface.mjs).
//
// MODE=survey (default) loads each scene, waits for its entry, clicks each tab a
// scene offers, hovers and clicks each Surface, and scrolls. It reports, per scene,
// which page boxes overlap and the episodes of each case. It asserts only that the
// recorder saw submissions and the page did not throw; the counts are the result.
//
// MODE=fixture switches gpu-studio to its materials tab with the page-first entry, and
// back; switchVerdict.mjs says what each switch must show. Each load switches twice, cold
// then warm, unless the fault declares fewer switches, and a fault that declares engines
// runs only on those. Every run checks that the card quad projects onto Backdrop Signal's
// page box within GEOMETRY_PX, and fails a page load whose page throws.
//
// Environment:
//   MODE=survey|fixture
//   BINDING=gpu|root  which entry's canvas draws are recorded (default gpu)
//   SCENES=a,b        survey scenes, as the lab's scene query (default: every /gpu scene)
//   ENGINES=native,snapdom   capture engines (default both)
//   DPRS=2            device scales (default 2)
//   LOADS=3           page loads per scene, or per engine and scale in fixture mode
//   FAULT=<name>      fixture only; see sourcePatches.mjs
//   FRONT=physical    root fixture only: Front Card draws with a physical transmission material
//   OUT=<file>        write every load's result as JSON

import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { createServer } from 'vite'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { COVER_CASES, caseTotals, coverEpisodes } from './coverCases.ts'
import { FOLD_PX, faults } from './faults.mjs'
import { installLiftCoverRecorder } from './pageRecorder.mjs'
import { installLiftCoverRootRecorder } from './rootRecorder.mjs'
import { sourcePatches } from './sourcePatches.mjs'
import { LAND_DEADLINE_MS, PAIR, ROOT_PAIR, SPLIT_PARTS, judgeRootSplit, judgeRootSwitch, judgeSwitch, mustLand } from './switchVerdict.mjs'
import { pixelChange, shotOf, shotWhileRightHeld } from './splitShots.mjs'
import { checkRemovedAfterDraw, checkRemovedSurface } from './removedSurface.mjs'
import { checkCaptureScale } from './captureScale.mjs'
import { reportSurvey } from './surveyReport.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
const MODE = process.env.MODE ?? 'survey'
const BINDING = process.env.BINDING ?? 'gpu'
if (BINDING !== 'gpu' && BINDING !== 'root') throw new Error(`Unknown BINDING ${BINDING}; known: gpu, root`)
const fault = process.env.FAULT || null
if (fault && !Object.hasOwn(faults, fault)) throw new Error(`Unknown FAULT ${fault}; known: ${Object.keys(faults).join(', ')}`)
const spec = fault ? faults[fault] : null
if (fault && MODE !== 'fixture') throw new Error('FAULT runs in MODE=fixture')
if (fault && !(spec.bindings ?? ['gpu']).includes(BINDING)) throw new Error(`FAULT=${fault} runs with BINDING=${(spec.bindings ?? ['gpu']).join(' or ')}`)
const ENGINES = (process.env.ENGINES ?? 'native,snapdom').split(',')
const DPRS = (process.env.DPRS ?? '2').split(',').map(Number)
const LOADS = Number(process.env.LOADS ?? 3)
if (ENGINES.some((e) => e !== 'native' && e !== 'snapdom')) throw new Error(`ENGINES=${ENGINES} names an unknown engine; known: native, snapdom`)
if (!DPRS.every((dpr) => dpr > 0)) throw new Error(`DPRS=${process.env.DPRS} must list device scales above 0`)
if (!(Number.isInteger(LOADS) && LOADS > 0)) throw new Error(`LOADS=${process.env.LOADS} must be a whole number above 0`)
// A selection that runs nothing would pass with nothing judged.
const RUN_ENGINES = ENGINES.filter((e) => !spec?.engines || spec.engines.includes(e))
if (RUN_ENGINES.length === 0) throw new Error(`FAULT=${fault} runs on ${spec.engines.join(', ')}, and ENGINES=${ENGINES} selects none of them`)
const FRONT = process.env.FRONT ?? null
if (FRONT && (FRONT !== 'physical' || BINDING !== 'root' || MODE !== 'fixture')) throw new Error('FRONT=physical runs with BINDING=root MODE=fixture')
const SURVEY = [
  'home', 'flight', 'selection', 'tear-planner', 'candidates', 'refraction', 'frontier-prototype', 'finish-demo',
  'slider', 'fisheye', 'material-finishes', 'veil', 'distortion-wave',
  'gpu-studio&tab=flight', 'gpu-studio&tab=fisheye', 'gpu-studio&tab=genie',
  'gpu-studio&tab=materials&entry=together', 'gpu-studio&tab=materials&entry=page', 'gpu-studio&tab=materials&entry=previous',
]
const ROOT_SURVEY = [
  'genie', 'plume', 'marble-hand', 'knobs', 'postcard', 'logo', 'review-notes', 'cutaway-prototype',
  'glass', 'optics', 'gallery', 'crystal', 'controls', 'gravity', 'polymer-prototype', 'beyond-prototype',
]
const SCENES = process.env.SCENES ? process.env.SCENES.split(',').filter(Boolean) : BINDING === 'root' ? ROOT_SURVEY : SURVEY
if (MODE === 'survey' && SCENES.length === 0) throw new Error(`SCENES=${process.env.SCENES} selects no scene`)
// A settled match-dom card draws exactly on its page box; a projection that is off by
// more than a device pixel at DPR 1 would misplace every overlap this probe reports.
const GEOMETRY_PX = 1.5
// The late fault enters the glass 1.5 s after mount; the switch waits past that.
const SWITCH_MS = 3500
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const ROOT_FIXTURE = BINDING === 'root' && MODE === 'fixture'
const server = await createServer({
  root: ROOT_FIXTURE ? path.join(import.meta.dirname, 'root-fixture') : path.join(ROOT, 'apps/lab'),
  configFile: ROOT_FIXTURE ? false : undefined,
  logLevel: 'error',
  server: { port: 0, host: '127.0.0.1', fs: { allow: [ROOT] } },
  plugins: [sourcePatchPlugin('lift-cover-patches', sourcePatches, () => ({ fault }))],
})
await server.listen()
const base = server.resolvedUrls.local[0]
const browser = await launchChrome({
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
  const partsDrawn = [...(recorder.partsDrawn ?? [])]
  recorder.partsDrawn?.clear()
  const out = {
    frames: recorder.frame,
    times: recorder.times,
    endT: performance.now(),
    unranked: recorder.instances.filter((i) => i.above === null).map((i) => `${i.hiddenLabel} under ${i.coverLabel}`),
    instances: recorder.instances.splice(0),
    selfCovers: recorder.selfCovers?.splice(0) ?? [],
    partsDrawn,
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
  const consoleErrors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const where = message.location()?.url ?? ''
    void Promise.all(message.args().map((arg) => arg.evaluate((value) => (value instanceof Error ? value.stack ?? String(value) : JSON.stringify(value) ?? String(value))).catch(() => '?')))
      .then((parts) => consoleErrors.push(`${parts.join(' ') || message.text()}${where ? ` (${where})` : ''}`))
  })
  await page.setViewport({ width: 1300, height: 900, deviceScaleFactor: dpr })
  const waitStall = spec?.waitStallMs ? { ms: spec.waitStallMs, label: PAIR.cover } : null
  const hold = spec?.hold ? { ...spec.hold, below: PAIR.cover } : null
  const stall = spec?.stall ? { ...spec.stall, below: spec.stall.fromBelow ? PAIR.cover : null } : null
  if (BINDING === 'root') await page.evaluateOnNewDocument(installLiftCoverRootRecorder, spec?.rootHold ?? null, spec?.rootFinishHoldMs ?? null)
  else await page.evaluateOnNewDocument(installLiftCoverRecorder, hold, stall, waitStall)
  const query = `${scene ? `scene=${scene}&bare` : ''}${engine === 'snapdom' ? '&capture=snapdom' : ''}${FRONT ? `&front=${FRONT}` : ''}${spec?.rootQuery ? `&${spec.rootQuery}` : ''}`
  await page.goto(new URL(`/?${query}`, base).href, { waitUntil: 'load' })
  if (engine === 'native') {
    const capable = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)
    assert.equal(capable, true, 'The native engine needs html-in-canvas (CanvasDrawElement)')
  }
  return { page, errors, consoleErrors }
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

// A fault that declares `fold` ends the window FOLD_PX below Backdrop Signal's top, read
// from the materials tab at full height, so the glass, 14 px lower, lies below the window.
async function foldAboveGlass(page, dpr) {
  await page.click('[data-testid="tab-materials"]')
  await sleep(1500)
  const top = await page.evaluate(() => document.querySelector('.gpu-backdrop-back').getBoundingClientRect().top)
  await page.click('[data-testid="tab-flight"]')
  await sleep(1500)
  await page.setViewport({ width: 1300, height: Math.round(top) + FOLD_PX, deviceScaleFactor: dpr })
  await sleep(1000)
  await drain(page)
}

const foldMissed = (page) => page.evaluate(() => {
  const back = document.querySelector('.gpu-backdrop-back')?.getBoundingClientRect()
  const front = document.querySelector('.gpu-backdrop-front')?.getBoundingClientRect()
  if (back && front && back.top < innerHeight && front.top >= innerHeight) return null
  return `the window ends at ${innerHeight} px, not between Backdrop Signal's top at ${back?.top} px and the glass's at ${front?.top} px`
})

const loads = []
const failures = []
let rootChecks = 0
try {
  if (ROOT_FIXTURE) {
    const engine = RUN_ENGINES[0]
    const removalCheck = { browser, base, engine, dpr: DPRS[0], label: `${fault ?? 'control'} ${engine} dpr${DPRS[0]}`, expectStale: Boolean(spec?.removalUnseen) }
    for (const check of [checkRemovedSurface, checkRemovedAfterDraw]) {
      const removed = await check(removalCheck)
      console.log(removed.line)
      rootChecks += 1
      failures.push(...removed.failures)
    }
    const frameRemoved = await checkRemovedAfterDraw({ ...removalCheck, subject: 'frame', expectStale: Boolean(spec?.frameRemovalUnseen) })
    console.log(frameRemoved.line)
    rootChecks += 1
    failures.push(...frameRemoved.failures)
    const scaleFaults = { mounted: Boolean(spec?.unplacedDensity), resized: Boolean(spec?.unplacedDensity || spec?.paintDrawDensity) }
    for (const subject of ['mounted', 'resized']) {
      const scale = await checkCaptureScale({ ...removalCheck, subject, expectOff: scaleFaults[subject] })
      console.log(scale.line)
      rootChecks += 1
      failures.push(...scale.failures)
    }
  }
  for (const engine of RUN_ENGINES) {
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
      if (ROOT_FIXTURE) {
        for (let load = 0; load < LOADS; load++) {
          const { page, errors, consoleErrors } = await openPage(null, engine, dpr)
          await sleep(2500)
          await drain(page)
          for (let visit = 0; visit < (spec?.switches ?? 2); visit++) {
            const splitBefore = spec?.split ? await shotOf(page, SPLIT_PARTS.left) : null
            await page.evaluate(() => globalThis.__liftCoverVisit())
            await page.evaluate(() => window.__rootFixture.lift(true))
            const splitDuring = spec?.split ? await shotWhileRightHeld(page) : null
            await sleep(SWITCH_MS)
            const landed = await page.waitForFunction(
              (labels) => labels.every((label) => [...window.__liftCover.partsDrawn].some((drawn) => drawn.startsWith(label))),
              { polling: 100, timeout: LAND_DEADLINE_MS }, Object.values(ROOT_PAIR),
            ).then(() => true, (error) => { if (error.name === 'TimeoutError') return false; throw error })
            const result = await drain(page)
            const label = `${fault ?? 'control'} ${engine} dpr${dpr} load ${load} switch ${visit}`
            const verdict = judgeRootSwitch({ label, fault, landed, result })
            loads.push({ label, frames: result.frames, episodes: verdict.episodes, errors })
            console.log(verdict.line + (errors.length ? `; ${errors.length} page errors` : ''))
            failures.push(...verdict.failures)
            if (result.frames === 0 && consoleErrors.length) console.log(`  console errors: ${[...new Set(consoleErrors)].slice(0, 5).join(' | ')}`)
            if (spec?.split) {
              const pixels = splitDuring ? await pixelChange(page, splitBefore, splitDuring) : null
              const split = judgeRootSplit({ label, fault, result, pixels })
              console.log(split.line)
              failures.push(...split.failures)
            }
            await page.evaluate(() => window.__rootFixture.lift(false))
            await sleep(1500)
            await drain(page)
          }
          if (errors.length) failures.push(`${engine} dpr${dpr} load ${load}: the page threw: ${errors.join(' | ')}`)
          await page.close()
        }
        continue
      }
      for (let load = 0; load < LOADS; load++) {
        const { page, errors } = await openPage(`gpu-studio&tab=flight&entry=${spec?.entry ?? 'page'}`, engine, dpr)
        await sleep(2500)
        await drain(page)
        if (spec?.fold) await foldAboveGlass(page, dpr)
        const geometry = []
        const caseId = fault ? faults[fault].caseId : null
        for (let visit = 0; visit < (spec?.switches ?? 2); visit++) {
          await page.evaluate(() => globalThis.__liftCoverVisit())
          await page.click('[data-testid="tab-materials"]')
          await sleep(spec?.switchMs ?? SWITCH_MS)
          const missed = spec?.fold ? await foldMissed(page) : null
          const landed = await page.waitForFunction(
            (labels) => labels.every((label) => [...window.__liftCover.landed].some((drawn) => drawn.startsWith(label))),
            { polling: 100, timeout: LAND_DEADLINE_MS }, mustLand(caseId),
          ).then(() => true, (error) => { if (error.name === 'TimeoutError') return false; throw error })
          const result = await drain(page)
          geometry.push(...result.geometry)
          const label = `${fault ?? 'control'} ${engine} dpr${dpr} load ${load} switch ${visit}`
          const verdict = judgeSwitch({ label, fault, spec, landed, result })
          loads.push({ label, frames: result.frames, episodes: verdict.episodes, waits: result.waits, errors })
          console.log(verdict.line + (errors.length ? `; ${errors.length} page errors` : ''))
          failures.push(...verdict.failures)
          if (missed) failures.push(`${label}: ${missed}`)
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
if (MODE === 'survey') reportSurvey({ loads, scenes: SCENES, binding: BINDING })
if (loads.length + rootChecks === 0) failures.push(`${fault ?? 'control'}: the selection judged no page load, switch or removal check`)
if (failures.length) {
  console.error(`\nlift-cover FAILED:\n  ${failures.join('\n  ')}`)
  process.exit(1)
}
console.log(`\nlift-cover ${MODE}${fault ? ` ${fault}` : ''} passed`)
