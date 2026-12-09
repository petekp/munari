// probe:materials-entry — what each card shows from the press on gpu-studio's
// materials tab until the view settles, cold and warm.
//
// The law (entryLooks.ts): after the press a card shows at most two looks, the
// page's and the scene's, and ends on its settled image. The probe also
// reports, without asserting, how many page frames and ms the view takes to
// settle, whether a card's first new look is already its settled one, and the
// longest frame interval in the switch.
//
// The fault this exists for (2026-12-09): Lacquer, Velvet and Glass Frosted
// drew their lit body under the page's flat body for 2 page frames before
// settling, about 30,000 px off their settled look each, on both engines at
// DPR 1 and 2. FAULT=page-body-lift restores it and must fail.
//
// Every page frame from the press to the end must appear in the recording
// (the screencast clock), or the recording is refused and taken again, up to
// 3 attempts. macOS records with the screencast; images can trail their page
// frames, so a card's look is judged per image, not per page frame.
//
// Environment:
//   ENGINES=native,snapdom   capture engines (default both)
//   DPRS=1,2                 device scales (default both)
//   FAULT=page-body-lift     serve the deliberate fault; the run passes only if it fails
//   OUT=<dir>                where the frames of a failing recording go
//   FRAMES=all               also write the frames of every passing recording to OUT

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
import { judgeCardEntry } from './entryLooks.ts'
import { faults, sourcePatches } from './sourcePatches.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
const ENGINES = (process.env.ENGINES ?? 'native,snapdom').split(',')
const DPRS = (process.env.DPRS ?? '1,2').split(',').map(Number)
const fault = process.env.FAULT || null
if (fault && !Object.hasOwn(faults, fault)) throw new Error(`Unknown FAULT ${fault}; known: ${Object.keys(faults).join(', ')}`)
const outDir = process.env.OUT ?? path.join(os.tmpdir(), `materials-entry-${Date.now()}`)
// MaterialsPanel's Surfaces, in the order it mounts them.
const CARDS = ['Lacquer Crimson', 'Velvet Midnight', 'Glass Frosted', 'Foil Manifest', 'Lacquer LTC', 'Bleed Glow', 'Backdrop Signal', 'Glass Refract']
const FINISH_CARDS = CARDS.slice(0, 3)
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
  const slots = [...document.querySelectorAll('.gpu-studio-stage [data-gpu-page-slot]')]
  if (slots.length !== cards.length) throw new Error(`Expected ${cards.length} page slots on the materials tab, found ${slots.length}`)
  const boxes = slots.map((slot) => slot.getBoundingClientRect())
  let previous = null
  let settled = null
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
  const count = (current, reference, width, scale) => {
    const counts = cards.map(() => 0)
    for (const [i, box] of boxes.entries()) {
      for (let y = Math.ceil(box.top * scale); y < Math.floor(box.bottom * scale); y++) {
        for (let x = Math.ceil(box.left * scale); x < Math.floor(box.right * scale); x++) {
          if (owner(x / scale, y / scale) !== i) continue
          const o = (y * width + x) * 4
          if (Math.abs(current[o] - reference[o]) > levels || Math.abs(current[o + 1] - reference[o + 1]) > levels || Math.abs(current[o + 2] - reference[o + 2]) > levels) counts[i]++
        }
      }
    }
    return counts
  }
  window.__entryScorer = {
    async settled(data) {
      settled = (await decode(data)).pixels
    },
    async score(data) {
      const { context, pixels, width, scale } = await decode(data)
      const pageFrame = window.__screencastClock.read(context, scale, scale)
      const changed = previous ? count(pixels, previous, width, scale) : cards.map(() => 0)
      const fromSettled = count(pixels, settled, width, scale)
      previous = pixels
      return { pageFrame, changed, fromSettled }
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

async function recordSwitch(page, label) {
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
    await settle(page, AFTER_FRAMES)
    const endFrame = await page.evaluate(() => window.__screencastClock.current())
    const capture = await recorder.stop({ throughPageFrame: endFrame, timeoutMs: 8000 })
    const frames = capture.frames
    assert.ok(frames.length > 0, `${label}: the recording holds no images`)
    await page.evaluate(installScorer, CARDS, LEVELS)
    await page.evaluate((data) => window.__entryScorer.settled(data), frames.at(-1).data)
    const scored = []
    for (const frame of frames) scored.push(await page.evaluate((data) => window.__entryScorer.score(data), frame.data))
    const times = await page.evaluate(() => window.__entryFrames)
    return { pressFrame, endFrame, frames, scored, times }
  } finally {
    await recorder.dispose()
  }
}

function judgeSwitch(label, { pressFrame, endFrame, scored, times }) {
  const shown = scored.map((s) => s.pageFrame)
  const seen = new Set(shown.filter((f) => f !== null))
  const missing = []
  for (let f = pressFrame; f <= endFrame; f++) if (!seen.has(f)) missing.push(f)
  if (missing.length) return { refused: `page frames ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? '…' : ''} are missing from the recording` }
  let press = -1
  for (const [i, f] of shown.entries()) if (f !== null && f <= pressFrame) press = i
  assert.ok(press >= 0, `${label}: no image shows the page before the press`)
  const entries = CARDS.map((name, c) => judgeCardEntry({
    name,
    changed: scored.map((s) => s.changed[c]),
    fromSettled: scored.map((s) => s.fromSettled[c]),
  }, press))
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
    entries,
    firstFrames: firstFrame === null ? null : firstFrame - pressFrame,
    settledFrames: settledFrame === null ? null : settledFrame - pressFrame,
    settledMs: settledFrame === null || pressT === null || timeOf(settledFrame) === null ? null : Math.round(timeOf(settledFrame) - pressT),
    longestFrameMs: Math.round(longest),
    firstLookSettled: entries.every((e) => e.firstChange === null || e.settledOnFirstChange),
  }
}

async function recordJudged(page, label) {
  const reasons = []
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const recording = await recordSwitch(page, label)
    const verdict = judgeSwitch(label, recording)
    if (!verdict.refused) return { ...verdict, recording, attempts: attempt }
    reasons.push(verdict.refused)
    // A refused switch is taken again from the flight tab, which leaves this one warm.
    await page.click('[data-testid=tab-flight]')
    await settle(page, 120)
  }
  return { refused: reasons.join('; ') }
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
  for (const engine of ENGINES) {
    for (const dpr of DPRS) {
      const page = await browser.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      page.setDefaultTimeout(WAIT_MS)
      try {
        await page.setViewport({ width: 1300, height: 900, deviceScaleFactor: dpr })
        const url = new URL('/', base)
        const query = new URLSearchParams({ scene: 'gpu-studio' })
        if (engine === 'snapdom') query.set('capture', 'snapdom')
        url.search = query.toString() + '&bare'
        await page.goto(url.href, { waitUntil: 'load' })
        if (engine === 'native') {
          const capable = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)
          assert.equal(capable, true, 'The native engine needs html-in-canvas (CanvasDrawElement)')
        }
        await page.waitForFunction(() => document.querySelector('[data-gpu-page-slot]')?.style.visibility === 'hidden')
        await settle(page, 60)
        for (const visit of ['cold', 'warm']) {
          const label = `${engine} dpr${dpr} ${visit}`
          if (visit === 'warm') {
            await page.click('[data-testid=tab-flight]')
            await settle(page, 120)
          }
          const result = await recordJudged(page, label)
          if (result.refused) {
            failures.push(`${label}: refused on every attempt (${result.refused})`)
            console.log(`${label}: REFUSED ${result.refused}`)
            continue
          }
          const bad = result.entries.filter((e) => e.fault)
          console.log(`${label}: press at page frame ${result.recording.pressFrame}, first new look +${result.firstFrames} frames, settled +${result.settledFrames} frames (${result.settledMs} ms), longest frame ${result.longestFrameMs} ms, first look settled: ${result.firstLookSettled ? 'yes' : 'no'}${result.attempts > 1 ? `, attempt ${result.attempts}` : ''}`)
          for (const e of result.entries) console.log(`  ${e.name.padEnd(16)} looks ${e.looks}  settled at image ${e.settledAt}${e.fault ? `  FAIL ${e.fault}` : ''}`)
          if (bad.length || process.env.FRAMES === 'all') {
            const dir = path.join(outDir, label.replaceAll(' ', '-'))
            mkdirSync(dir, { recursive: true })
            for (const [i, frame] of result.recording.frames.entries()) writeFileSync(path.join(dir, `${String(i).padStart(3, '0')}-pf${result.recording.scored[i].pageFrame}.png`), Buffer.from(frame.data, 'base64'))
            for (const e of bad) failures.push(`${label} ${e.name}: ${e.fault}`)
          }
          if (fault && FINISH_CARDS.every((name) => bad.some((e) => e.name === name))) caught.push(label)
        }
        if (errors.length) failures.push(`${engine} dpr${dpr}: page errors: ${errors.join('; ')}`)
      } finally {
        await page.close()
      }
    }
  }
} finally {
  await browser.close()
  await server.close()
}

const expected = ENGINES.length * DPRS.length * 2
if (fault) {
  console.log(`FAULT ${fault}: caught in ${caught.length} of ${expected} switches`)
  if (caught.length !== expected) {
    console.error('The fault must fail every finish card in every switch')
    process.exit(1)
  }
} else if (failures.length) {
  console.error(`${failures.length} failures; frames in ${outDir}`)
  for (const f of failures) console.error('  ' + f)
  process.exit(1)
} else {
  console.log(`materials-entry: ${expected} switches, every card showed at most the page's look and its settled look`)
}
