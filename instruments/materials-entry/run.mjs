// probe:materials-entry — what each card shows from the press on gpu-studio's
// materials tab until the view settles, cold and warm, for each way a tab can
// enter (SurfaceReveal: together, page first, keeping the previous tab).
//
// The laws are in entryLooks.ts. For the page entry, each engine and scale first
// records the materials tab in a page whose cards never lift (the page-look flag
// in sourcePatches.mjs); its last image is each card's page look. The probe also reports, without asserting,
// how many page frames and ms the view takes to settle and the longest frame
// interval in the switch.
//
// Each entry has a deliberate fault the run must fail on every switch:
//   page-hidden-lift (page)      a lifting card hides its page copy, so it shows
//                    the empty stage in place of its page look
//   page-body-lift   (page)      the lifting copy keeps the page body, so each
//                    finish card drew its lit body under the flat page color for 2
//                    page frames (2026-12-09)
//   reveal-early     (together)  the section admits before its draws can encode
//   previous-draws   (previous)  the reveal submission still draws the previous tab
//   bounce-hides     (previous)  a switch back before the new tab appears starts a
//                    new reveal of the tab on screen, which then withholds itself
//
// Each page load records a cold switch, a warm one, and a bounce: a click on
// the materials tab followed at once by one on the flight tab.
//
// Every page frame from the press to the end must appear in the recording
// (the screencast clock), or the recording is refused and taken again, up to
// 3 attempts. macOS records with the screencast; images can trail their page
// frames, so a card's look is judged per image, not per page frame.
//
// Environment:
//   ENTRIES=together,page,previous   entries to run (default all)
//   ENGINES=native,snapdom           capture engines (default both)
//   DPRS=1,2                         device scales (default both)
//   FAULT=<name>                     serve a deliberate fault; runs its entry, passes only if its rule fails every switch
//   OUT=<dir>                        where the frames of a failing recording go
//   FRAMES=all                       also write the frames of every passing recording to OUT
//
// Limits: a card is judged on its page box, so one drawn outside its box is unseen.

import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createServer } from '../checkServer.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { createScreencastRecorder } from '../screencastRecording.ts'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { judgeBounce, judgeCardEntry, judgeTogether } from './entryLooks.ts'
import { installScorer, logFrameTimes } from './pageScoring.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
const fault = process.env.FAULT || null
if (fault && !Object.hasOwn(faults, fault)) throw new Error(`Unknown FAULT ${fault}; known: ${Object.keys(faults).join(', ')}`)
const ENTRIES = fault ? [faults[fault].entry] : (process.env.ENTRIES ?? 'together,page,previous').split(',')
const ENGINES = (process.env.ENGINES ?? 'native,snapdom').split(',')
const VISITS = ['cold', 'warm', 'bounce']
const DPRS = (process.env.DPRS ?? '1,2').split(',').map(Number)
const outDir = process.env.OUT ?? path.join(os.tmpdir(), `materials-entry-${Date.now()}`)
// MaterialsPanel's Surfaces, in the order it mounts them.
const CARDS = ['Lacquer Crimson', 'Velvet Midnight', 'Glass Frosted', 'Foil Manifest', 'Lacquer LTC', 'Bleed Glow', 'Backdrop Signal', 'Glass Refract']
// Longer than a cold switch took to settle on this Mac (7 page frames, 2026-12-09).
const AFTER_FRAMES = 60
const ATTEMPTS = 3
// bounce-hides must fail on this React error, not on whatever else reaches the console.
const DUPLICATE_KEY = 'Encountered two children with the same key'
const WAIT_MS = 30_000
// A changed pixel moves a channel by more than this; the scene's settled frames repeat exactly.
const LEVELS = 2

const settle = (page, frames) => page.evaluate((frames) => new Promise((resolve) => {
  let left = frames
  const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
  requestAnimationFrame(step)
}), frames)

// ── one switch ─────────────────────────────────────────────────────────────

// A bounce clicks the flight tab straight after the materials tab, before the materials can appear.
// The second click is a DOM click so the pointer, which the key light follows, stays put.
async function recordSwitch(page, label, bounce, pageLook = null) {
  const cards = bounce ? [] : CARDS
  const tab = await page.$('[data-testid=tab-materials]')
  await tab.hover()
  await settle(page, 10)
  const recorder = await createScreencastRecorder(page, { format: 'png', everyNthFrame: 1 })
  try {
    await recorder.start()
    await page.waitForFunction(() => window.__screencastClock?.current() != null)
    await page.evaluate(logFrameTimes)
    await settle(page, 3)
    const pressFrame = await page.evaluate(() => window.__screencastClock.current())
    await tab.click()
    if (bounce) {
      await page.$eval('[data-testid=tab-flight]', (flight) => flight.click())
      // A content still waiting can change the stage when its deadline (maxWaitMs, 1500 ms by default) releases it.
      await page.waitForFunction(() => !document.querySelector('[data-munari-reveal]'), { timeout: 4000 })
    }
    await settle(page, AFTER_FRAMES)
    const endFrame = await page.evaluate(() => window.__screencastClock.current())
    const capture = await recorder.stop({ throughPageFrame: endFrame, timeoutMs: 8000 })
    const frames = capture.frames
    assert.ok(frames.length > 0, `${label}: the recording holds no images`)
    await page.evaluate(installScorer, cards, LEVELS)
    const shown = []
    for (const frame of frames) shown.push(await page.evaluate((data) => window.__entryScorer.pageFrame(data), frame.data))
    let press = -1
    for (const [i, f] of shown.entries()) if (f !== null && f <= pressFrame) press = i
    const scored = []
    if (press >= 0) {
      await page.evaluate((data) => window.__entryScorer.reference('settled', data), frames.at(-1).data)
      await page.evaluate((data) => window.__entryScorer.reference('before', data), frames[press].data)
      if (pageLook) await page.evaluate((data) => window.__entryScorer.reference('page', data), pageLook)
      for (const frame of frames) scored.push(await page.evaluate((data) => window.__entryScorer.score(data), frame.data))
    }
    const times = await page.evaluate(() => window.__entryFrames)
    return { pressFrame, endFrame, frames, shown, press, scored, times }
  } finally {
    await recorder.dispose()
  }
}

function judgeSwitch(label, entry, bounce, { pressFrame, endFrame, shown, press, scored, times }) {
  const seen = new Set(shown.filter((f) => f !== null))
  const missing = []
  for (let f = pressFrame; f <= endFrame; f++) if (!seen.has(f)) missing.push(f)
  if (missing.length) return { refused: `page frames ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? '…' : ''} are missing from the recording` }
  assert.ok(press >= 0, `${label}: no image shows the page before the press`)
  const trace = (name, c) => {
    const counts = {
      name,
      changed: scored.map((s) => s.changed[c]),
      fromSettled: scored.map((s) => s.fromSettled[c]),
      fromBefore: scored.map((s) => s.fromBefore[c]),
      offBackground: scored.map((s) => s.offBackground[c]),
    }
    if (scored[0]?.fromPage) counts.fromPage = scored.map((s) => s.fromPage[c])
    return counts
  }
  if (bounce) return { bounce: judgeBounce(trace('Stage', 0), press, entry), entries: [] }
  const entries = CARDS.map((name, c) => judgeCardEntry(trace(name, c), press, entry))
  const stage = entry === 'previous' ? judgeCardEntry(trace('Stage', CARDS.length), press, entry) : null
  const together = judgeTogether(entries, entry)
  const settledImage = Math.max(...entries.map((e) => e.settledAt ?? Infinity))
  const firstImage = Math.min(...entries.map((e) => e.firstChange ?? Infinity))
  const frameAt = (i) => shown[i] ?? null
  const timeOf = (frame) => times.find((t) => t.frame === frame)?.t ?? null
  const settledFrame = Number.isFinite(settledImage) ? frameAt(settledImage) : null
  const firstFrame = Number.isFinite(firstImage) ? frameAt(firstImage) : null
  const windowTimes = times.filter((t) => t.frame >= pressFrame && (settledFrame === null || t.frame <= settledFrame))
  let longest = 0
  for (let i = 1; i < windowTimes.length; i++) longest = Math.max(longest, windowTimes[i].t - windowTimes[i - 1].t)
  const pressT = timeOf(pressFrame)
  return {
    entries: stage ? [...entries, stage] : entries,
    together,
    firstFrames: firstFrame === null ? null : firstFrame - pressFrame,
    settledFrames: settledFrame === null ? null : settledFrame - pressFrame,
    settledMs: settledFrame === null || pressT === null || timeOf(settledFrame) === null ? null : Math.round(timeOf(settledFrame) - pressT),
    longestFrameMs: Math.round(longest),
  }
}

// The page look: the last image of a switch in a page whose cards never lift, checked to hold
// every card on the page. The switch is recorded as the probe records every other one.
async function recordPageLook(page, label) {
  const tab = await page.$('[data-testid=tab-materials]')
  await tab.hover()
  await settle(page, 10)
  const recorder = await createScreencastRecorder(page, { format: 'png', everyNthFrame: 1 })
  try {
    await recorder.start()
    await page.waitForFunction(() => window.__screencastClock?.current() != null)
    await tab.click()
    await settle(page, AFTER_FRAMES)
    const shownOnPage = await page.evaluate(() => [...document.querySelectorAll('.gpu-studio-stage [data-gpu-page-slot]')]
      .filter((slot) => slot.style.visibility !== 'hidden').length)
    assert.equal(shownOnPage, CARDS.length, `${label}: ${shownOnPage} of ${CARDS.length} cards show on the page in the page-look recording`)
    const endFrame = await page.evaluate(() => window.__screencastClock.current())
    const capture = await recorder.stop({ throughPageFrame: endFrame, timeoutMs: 8000 })
    const last = capture.frames.at(-1)
    assert.ok(last, `${label}: the page-look recording holds no images`)
    return last.data
  } finally {
    await recorder.dispose()
  }
}

// `prepare` puts the page back in the state the switch starts from: a fresh
// load for a cold switch, the flight tab after a visit for a warm one.
async function recordJudged(page, label, entry, bounce, prepare, pageLook) {
  const reasons = []
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    await prepare()
    const recording = await recordSwitch(page, label, bounce, pageLook)
    const verdict = judgeSwitch(label, entry, bounce, recording)
    if (!verdict.refused) return { ...verdict, recording, attempts: attempt }
    reasons.push(verdict.refused)
  }
  return { refused: reasons.join('; ') }
}

const writeFrames = (label, recording, pageLook = null) => {
  const dir = path.join(outDir, label.replaceAll(' ', '-'))
  mkdirSync(dir, { recursive: true })
  if (pageLook) writeFileSync(path.join(dir, 'page-look.png'), Buffer.from(pageLook, 'base64'))
  for (const [i, frame] of recording.frames.entries()) writeFileSync(path.join(dir, `${String(i).padStart(3, '0')}-pf${recording.shown[i]}.png`), Buffer.from(frame.data, 'base64'))
}

// ── run ────────────────────────────────────────────────────────────────────

const server = await createServer({
  root: path.join(ROOT, 'apps/lab'),
  logLevel: 'error',
  server: { port: 0, host: '127.0.0.1' },
  plugins: [sourcePatchPlugin('materials-entry-patches', sourcePatches, () => ({ fault }))],
})
await server.listen()
const base = server.resolvedUrls.local[0]
const browser = await launchChrome({
  executablePath: requireChrome(),
  headless: true,
  defaultViewport: null,
  args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--window-size=1400,1000'],
})
// Each card's page look for one engine and scale, recorded in its own page with the page-look flag set.
async function pageLookFor(url, dpr, label) {
  const page = await browser.newPage()
  try {
    page.setDefaultTimeout(WAIT_MS)
    await page.evaluateOnNewDocument(() => { globalThis.__materialsEntryPageLook = true })
    await page.setViewport({ width: 1300, height: 900, deviceScaleFactor: dpr })
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => document.querySelector('[data-gpu-page-slot]')?.style.visibility === 'hidden')
    await settle(page, 60)
    return await recordPageLook(page, label)
  } finally {
    await page.close()
  }
}

const failures = []
const caught = []
try {
  for (const entry of ENTRIES) {
    for (const engine of ENGINES) {
      for (const dpr of DPRS) {
        const page = await browser.newPage()
        const errors = []
        page.on('pageerror', (error) => errors.push(String(error)))
        // React reports broken reconciliation, such as two contents under one key, only on the console.
        // The lab ships no favicon, so Chrome's automatic request for one is the only expected 404.
        page.on('console', (message) => {
          const url = message.location()?.url ?? ''
          if (message.type() === 'error' && !url.endsWith('/favicon.ico')) errors.push(`${message.text()} ${url}`)
        })
        page.setDefaultTimeout(WAIT_MS)
        try {
          await page.setViewport({ width: 1300, height: 900, deviceScaleFactor: dpr })
          const url = new URL('/', base)
          const query = new URLSearchParams({ scene: 'gpu-studio', entry })
          if (engine === 'snapdom') query.set('capture', 'snapdom')
          url.search = query.toString() + '&bare'
          const load = async () => {
            await page.goto(url.href, { waitUntil: 'load' })
            if (engine === 'native') {
              const capable = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)
              assert.equal(capable, true, 'The native engine needs html-in-canvas (CanvasDrawElement)')
            }
            await page.waitForFunction(() => document.querySelector('[data-gpu-page-slot]')?.style.visibility === 'hidden')
            await settle(page, 60)
          }
          const pageLook = entry === 'page' ? await pageLookFor(url.href, dpr, `${entry} ${engine} dpr${dpr} page look`) : null
          const revisit = async () => {
            await page.click('[data-testid=tab-flight]')
            await settle(page, 120)
          }
          for (const visit of VISITS) {
            const label = `${entry} ${engine} dpr${dpr} ${visit}`
            const errorsBefore = errors.length
            const result = await recordJudged(page, label, entry, visit === 'bounce', visit === 'cold' ? load : revisit, pageLook)
            const visitErrors = errors.splice(errorsBefore).map((e) => `console or page error: ${e.slice(0, 160)}`)
            if (result.refused) {
              failures.push(`${label}: refused on every attempt (${result.refused})`)
              console.log(`${label}: REFUSED ${result.refused}`)
              continue
            }
            if (visit === 'bounce') {
              const problems = [...(result.bounce ? [`Stage: ${result.bounce}`] : []), ...visitErrors]
              console.log(`${label}: ${problems.length ? `FAIL ${problems.join('; ')}` : 'returned to the flight tab'}${result.attempts > 1 ? `, attempt ${result.attempts}` : ''}`)
              if (problems.length || process.env.FRAMES === 'all') writeFrames(label, result.recording)
              for (const p of problems) failures.push(`${label} ${p}`)
              if (fault && faults[fault].visits.includes(visit)) caught.push({ pixels: Boolean(result.bounce), console: visitErrors.some((e) => e.includes(DUPLICATE_KEY)) })
              continue
            }
            const bad = result.entries.filter((e) => e.fault)
            const problems = [...bad.map((e) => `${e.name}: ${e.fault}`), ...visitErrors]
            for (const e of visitErrors) console.log(`  FAIL ${e}`)
            if (result.together) problems.push(result.together)
            console.log(`${label}: press at page frame ${result.recording.pressFrame}, first new look +${result.firstFrames} frames, settled +${result.settledFrames} frames (${result.settledMs} ms), longest frame ${result.longestFrameMs} ms${result.attempts > 1 ? `, attempt ${result.attempts}` : ''}`)
            for (const e of result.entries) console.log(`  ${e.name.padEnd(16)} ${e.sequence.join(' > ').padEnd(28)} looks ${e.looks}  settled at image ${e.settledAt}${e.fault ? `  FAIL ${e.fault}` : ''}`)
            if (result.together) console.log(`  FAIL ${result.together}`)
            if (problems.length || process.env.FRAMES === 'all') writeFrames(label, result.recording, pageLook)
            for (const p of problems) failures.push(`${label} ${p}`)
            if (fault && faults[fault].visits.includes(visit)) caught.push({ pixels: Boolean(bad.length || result.together), console: visitErrors.some((e) => e.includes(DUPLICATE_KEY)) })
          }
          if (errors.length) failures.push(`${entry} ${engine} dpr${dpr}: page errors: ${errors.join('; ')}`)
        } finally {
          await page.close()
        }
      }
    }
  }
} finally {
  await browser.close()
  await server.close()
}

const expected = ENTRIES.length * ENGINES.length * DPRS.length * (fault ? faults[fault].visits.length : VISITS.length)
if (fault) {
  const rule = faults[fault].caughtBy
  const byPixels = caught.filter((c) => c.pixels).length
  const byConsole = caught.filter((c) => c.console).length
  const byRule = rule === 'pixels' ? byPixels : byConsole
  console.log(`FAULT ${fault}: caught by ${rule} in ${byRule} of ${expected} switches (pixels ${byPixels}, console errors ${byConsole})`)
  if (byRule !== expected) {
    console.error(`The fault must fail every switch it targets by ${rule}`)
    process.exit(1)
  }
} else if (failures.length) {
  console.error(`${failures.length} failures; frames in ${outDir}`)
  for (const f of failures) console.error('  ' + f)
  process.exit(1)
} else {
  console.log(`materials-entry: ${expected} switches, every card kept to its entry's looks`)
}
