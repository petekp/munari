// probe:materials-entry — what each card shows from the press on gpu-studio's
// materials tab until the view settles, cold and warm, for each way a tab can
// enter (SurfaceReveal: together, page first, keeping the previous tab).
//
// The laws are in entryLooks.ts. The probe also reports, without asserting,
// how many page frames and ms the view takes to settle and the longest frame
// interval in the switch.
//
// Each entry has a deliberate fault the run must fail on every switch:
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
//   FAULT=<name>                     serve a deliberate fault; runs its entry, passes only if every switch fails
//   OUT=<dir>                        where the frames of a failing recording go
//   FRAMES=all                       also write the frames of every passing recording to OUT

import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { createScreencastRecorder } from '../screencastRecording.ts'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { judgeBounce, judgeCardEntry, judgeTogether } from './entryLooks.ts'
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
const WAIT_MS = 30_000
// A changed pixel moves a channel by more than this; the scene's settled frames repeat exactly.
const LEVELS = 2

const settle = (page, frames) => page.evaluate((frames) => new Promise((resolve) => {
  let left = frames
  const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
  requestAnimationFrame(step)
}), frames)

// ── in-page scoring ────────────────────────────────────────────────────────

function installScorer(cards, levels) {
  const slots = cards.length ? [...document.querySelectorAll('.gpu-studio-stage [data-gpu-page-slot]')] : []
  if (slots.length !== cards.length) throw new Error(`Expected ${cards.length} page slots on the materials tab, found ${slots.length}`)
  const boxes = slots.map((slot) => slot.getBoundingClientRect())
  const header = document.querySelector('.gpu-studio-topbar')?.getBoundingClientRect()
  if (!header) throw new Error('No gpu-studio header')
  // The stage is everything below the header, where both tabs draw.
  const stage = { left: 0, right: innerWidth, top: header.bottom + 4, bottom: innerHeight }
  // The recording's page clock draws its own changing marks; they are not part of the stage.
  const clockMarks = [...document.querySelectorAll('[data-screencast-clock]')].map((mark) => mark.getBoundingClientRect())
  if (!clockMarks.length) throw new Error('No screencast clock marks to leave out of the stage')
  const inClockMark = (x, y) => clockMarks.some((b) => x >= b.left - 1 && x < b.right + 1 && y >= b.top - 1 && y < b.bottom + 1)
  const references = {}
  const decode = async (data) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.drawImage(image, 0, 0)
    return { context, pixels: context.getImageData(0, 0, image.width, image.height).data, width: image.width, scale: image.width / innerWidth }
  }
  // Each card's region is its page box minus every other card's box, so overlapping cards are judged apart.
  const owner = (x, y) => {
    let found = -1
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]
      if (x >= b.left && x < b.right && y >= b.top && y < b.bottom) {
        if (found !== -1) return -1
        found = i
      }
    }
    return found
  }
  const differs = (a, o, b, p) => Math.abs(a[o] - b[p]) > levels || Math.abs(a[o + 1] - b[p + 1]) > levels || Math.abs(a[o + 2] - b[p + 2]) > levels
  const count = (current, reference, width, scale) => {
    const counts = [...cards, 'Stage'].map(() => 0)
    const solid = !reference.length
    for (const [i, box] of [...boxes, stage].entries()) {
      for (let y = Math.ceil(box.top * scale); y < Math.floor(box.bottom * scale); y++) {
        for (let x = Math.ceil(box.left * scale); x < Math.floor(box.right * scale); x++) {
          if (box === stage ? inClockMark(x / scale, y / scale) : owner(x / scale, y / scale) !== i) continue
          const o = (y * width + x) * 4
          if (differs(current, o, solid ? reference.color : reference, solid ? 0 : o)) counts[i]++
        }
      }
    }
    return counts
  }
  window.__entryScorer = {
    async pageFrame(data) {
      const { context, scale } = await decode(data)
      return window.__screencastClock.read(context, scale, scale)
    },
    async reference(name, data) {
      const { pixels, width, scale } = await decode(data)
      references[name] = pixels
      if (name === 'settled') {
        // The page background, read where no tab draws: the stage's bottom-left corner.
        const o = (Math.floor((innerHeight - 8) * scale) * width + Math.floor(8 * scale)) * 4
        references.background = { length: 0, color: [pixels[o], pixels[o + 1], pixels[o + 2]] }
      }
    },
    async score(data) {
      const { pixels, width, scale } = await decode(data)
      const changed = references.previous ? count(pixels, references.previous, width, scale) : [...cards, 'Stage'].map(() => 0)
      references.previous = pixels
      return {
        changed,
        fromSettled: count(pixels, references.settled, width, scale),
        fromBefore: count(pixels, references.before, width, scale),
        offBackground: count(pixels, references.background, width, scale),
      }
    },
  }
}

function logFrameTimes() {
  window.__entryFrames = []
  const step = (t) => {
    const frame = window.__screencastClock?.current()
    if (frame != null) window.__entryFrames.push({ frame, t })
    if (window.__screencastClock) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

// ── one switch ─────────────────────────────────────────────────────────────

// A bounce clicks the flight tab straight after the materials tab, before the materials can appear.
// The second click is a DOM click so the pointer, which the key light follows, stays put.
async function recordSwitch(page, label, bounce) {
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
  const trace = (name, c) => ({
    name,
    changed: scored.map((s) => s.changed[c]),
    fromSettled: scored.map((s) => s.fromSettled[c]),
    fromBefore: scored.map((s) => s.fromBefore[c]),
    offBackground: scored.map((s) => s.offBackground[c]),
  })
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

// `prepare` puts the page back in the state the switch starts from: a fresh
// load for a cold switch, the flight tab after a visit for a warm one.
async function recordJudged(page, label, entry, bounce, prepare) {
  const reasons = []
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    await prepare()
    const recording = await recordSwitch(page, label, bounce)
    const verdict = judgeSwitch(label, entry, bounce, recording)
    if (!verdict.refused) return { ...verdict, recording, attempts: attempt }
    reasons.push(verdict.refused)
  }
  return { refused: reasons.join('; ') }
}

const writeFrames = (label, recording) => {
  const dir = path.join(outDir, label.replaceAll(' ', '-'))
  mkdirSync(dir, { recursive: true })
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
const browser = await puppeteer.launch({
  executablePath: requireChrome(),
  headless: true,
  defaultViewport: null,
  args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--window-size=1400,1000'],
})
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
          const revisit = async () => {
            await page.click('[data-testid=tab-flight]')
            await settle(page, 120)
          }
          for (const visit of VISITS) {
            const label = `${entry} ${engine} dpr${dpr} ${visit}`
            const errorsBefore = errors.length
            const result = await recordJudged(page, label, entry, visit === 'bounce', visit === 'cold' ? load : revisit)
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
              if (fault && problems.length && faults[fault].visits.includes(visit)) caught.push(result.bounce ? 'pixels' : 'console')
              continue
            }
            const bad = result.entries.filter((e) => e.fault)
            const problems = [...bad.map((e) => `${e.name}: ${e.fault}`), ...visitErrors]
            for (const e of visitErrors) console.log(`  FAIL ${e}`)
            if (result.together) problems.push(result.together)
            console.log(`${label}: press at page frame ${result.recording.pressFrame}, first new look +${result.firstFrames} frames, settled +${result.settledFrames} frames (${result.settledMs} ms), longest frame ${result.longestFrameMs} ms${result.attempts > 1 ? `, attempt ${result.attempts}` : ''}`)
            for (const e of result.entries) console.log(`  ${e.name.padEnd(16)} ${e.sequence.join(' > ').padEnd(28)} looks ${e.looks}  settled at image ${e.settledAt}${e.fault ? `  FAIL ${e.fault}` : ''}`)
            if (result.together) console.log(`  FAIL ${result.together}`)
            if (problems.length || process.env.FRAMES === 'all') writeFrames(label, result.recording)
            for (const p of problems) failures.push(`${label} ${p}`)
            if (fault && problems.length && faults[fault].visits.includes(visit)) caught.push(bad.length || result.together ? 'pixels' : 'console')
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
  const byPixels = caught.filter((rule) => rule === 'pixels').length
  console.log(`FAULT ${fault}: caught in ${caught.length} of ${expected} switches (${byPixels} by pixels, ${caught.length - byPixels} by a console error alone)`)
  if (caught.length !== expected) {
    console.error('The fault must fail every switch')
    process.exit(1)
  }
} else if (failures.length) {
  console.error(`${failures.length} failures; frames in ${outDir}`)
  for (const f of failures) console.error('  ' + f)
  process.exit(1)
} else {
  console.log(`materials-entry: ${expected} switches, every card kept to its entry's looks`)
}
