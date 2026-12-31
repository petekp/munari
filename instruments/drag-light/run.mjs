// drag-light — how far a dragged slider and its light trail the pointer, and
// what the time goes to. README.md holds the plan and the limits.
//
//   node instruments/drag-light/run.mjs
//
// It drives the lab's ?scene=drag-light with a real mouse, records every page
// frame, and reads the thumb's and the light's place from the pixels. A second
// set of page loads, with no recorder, times the capture, the upload, the main
// thread and the GPU.
//
// Environment: one run loads each arm once and makes DRAG_LIGHT_DRAGS (3) drags.
// The plan's figures come from 4 runs of 6 drags, every other one with
// DRAG_LIGHT_REVERSE=1, read together by report.mjs. DRAG_LIGHT_ARMS picks arms by
// name, DRAG_LIGHT_PARTS picks from trail,main,gpu, and DRAG_LIGHT_OUTPUT is the
// folder for raw.json.
//
// Ownership: this file drives the page and reads pixels; trail.ts does the
// arithmetic; report.mjs prints the tables.

import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { loadavg, tmpdir } from 'node:os'
import path from 'node:path'
import { openLab } from '../labGate.mjs'
import { installPassTimer } from '../passTimer.mjs'
import { installScreencastClock } from '../screencastCoverage.ts'
import { createScreencastRecorder, scoreScreencast } from '../screencastRecording.ts'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { reportOf } from './report.mjs'
import { sourcePatches } from './sourcePatches.mjs'

const DRAGS = Number(process.env.DRAG_LIGHT_DRAGS ?? 3)
const PARTS = (process.env.DRAG_LIGHT_PARTS ?? 'trail,main,gpu').split(',')
const OUTPUT = path.resolve(process.env.DRAG_LIGHT_OUTPUT ?? path.join(tmpdir(), 'munari-drag-light'))
const VIEWPORT = { width: 380, height: 440, deviceScaleFactor: 2 }
const SEND_EVERY_MS = 8
const SWEEP_MS = 800
const REST_MS = 350
const THUMB = 28
/** Page frames a still place gets before its picture is read. */
const SETTLE_FRAMES = 24
const PLACES = 15

const ENGINES = { 'html-in-canvas': '', snapdom: '&capture=snapdom' }
const PANELS = [
  { arm: 'a', query: 'light=off' },
  { arm: 'b', query: 'light=on', light: true },
  { arm: 'c', query: 'light=alone', light: true, alone: true },
  { arm: 'three', query: 'renderer=three' },
  { arm: 'b-held', query: 'light=on&hold=1', light: true, trailOnly: true },
  { arm: 'b-late', query: 'light=on&hold=3', light: true, trailOnly: true },
]
const ARMS = [
  { name: 'plain', arm: 'plain', engine: null, query: 'renderer=page', trailOnly: true },
  ...PANELS.flatMap((panel) => Object.entries(ENGINES).map(([engine, asked]) =>
    ({ ...panel, engine, name: `${panel.arm} ${engine}`, query: panel.query + asked }))),
]
const wanted = process.env.DRAG_LIGHT_ARMS?.split(',')
const arms = ARMS.filter((arm) => !wanted || wanted.includes(arm.name) || wanted.includes(arm.arm))
assert.ok(arms.length > 0, `DRAG_LIGHT_ARMS names none of ${ARMS.map((arm) => arm.name).join(', ')}`)

const nextSend = () => new Promise((resolve) => setTimeout(resolve, SEND_EVERY_MS))

/** Runs in the page before its scripts: every input the page handles, and the frames it makes. */
function watchInputs() {
  const drag = { inputs: [], frame: 0, alone: false }
  window.__drag = drag
  const count = () => { drag.frame++; requestAnimationFrame(count) }
  requestAnimationFrame(count)
  let moved = null
  const add = (place) => drag.inputs.push({ time: moved, frame: window.__screencastClock?.current() ?? drag.frame, place })
  addEventListener('pointermove', (event) => {
    // The library hands a drawn panel copies of the pointer's events.
    if (!event.isTrusted) return
    moved = event.timeStamp
    if (drag.alone && event.buttons === 1) add(Math.min(drag.right, Math.max(drag.left, event.clientX)))
  }, { capture: true })
  addEventListener('input', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'range' && moved !== null) {
      drag.place = drag.left + (event.target.valueAsNumber / 100) * (drag.right - drag.left)
      add(drag.place)
    }
  }, { capture: true })
}

/** Runs in the page before its scripts: main-thread ms of each capture draw and each texture upload. */
function watchWork() {
  window.__dragDraws = []
  window.__dragCaptures = []
  window.__dragUploads = []
  const time = (target, name, list) => {
    const original = target?.[name]
    if (!original) return
    target[name] = function (...args) {
      const start = performance.now()
      try { return original.apply(this, args) } finally { list.push(performance.now() - start) }
    }
  }
  time(CanvasRenderingContext2D.prototype, 'drawElementImage', window.__dragDraws)
  time(globalThis.GPUQueue?.prototype, 'copyExternalImageToTexture', window.__dragUploads)
}

/** Runs in the page: reads the thumb's middle and the glow's strength from one image. */
function readPlaces(_reference, { thumbRow, lightRow, left, right }) {
  const rows = []
  return {
    inspect(image) {
      const scale = image.width / window.innerWidth
      const strip = (y, height) => image.ctx.getImageData(Math.round(left * scale), Math.round(y * scale), Math.round((right - left) * scale), Math.round(height * scale))
      const thumb = strip(thumbRow, 2)
      let weight = 0
      let sum = 0
      for (let i = 0; i < thumb.width * thumb.height; i++) {
        if (thumb.data[i * 4 + 2] < 110) continue
        weight++
        sum += i % thumb.width
      }
      const glow = strip(lightRow, 4)
      let red = 0
      for (let i = 0; i < glow.data.length; i += 4) red += glow.data[i]
      const value = { thumb: weight > 0 ? left + (sum / weight + 0.5) / scale : null, glow: red / (glow.data.length / 4) }
      rows.push(value)
      return value
    },
    summarize: () => rows.length,
  }
}

const framesPass = (page, frames) => page.evaluate((count) => new Promise((resolve) => {
  const from = window.__drag.frame
  // fixed-wait: a held place needs the same time on every arm, also when nothing repaints
  const look = () => (window.__drag.frame - from >= count ? resolve() : requestAnimationFrame(look))
  look()
}), frames)

async function openPage(browser, baseUrl, arm, part) {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.setViewport(VIEWPORT)
  await page.evaluateOnNewDocument(watchInputs)
  if (part === 'main') await page.evaluateOnNewDocument(watchWork)
  if (part === 'gpu') await page.evaluateOnNewDocument(installPassTimer)
  await page.goto(`${baseUrl}/?scene=drag-light&bare&${arm.query}`, { waitUntil: 'load' })
  const presented = arm.engine === null ? 'page' : 'scene'
  await page.waitForSelector(`.drag-light[data-presentation="${presented}"] input[type="range"]`, { timeout: 60_000 })
  await page.evaluate(() => document.fonts.ready.then(() => {}))
  if (arm.engine !== null) assert.equal(await page.evaluate(() => window.__munari.engine()), arm.engine, `${arm.name} runs on its engine`)
  const box = await page.evaluate((alone, thumb) => {
    const track = document.querySelector('input[type="range"]').getBoundingClientRect()
    const panel = document.querySelector('.drag-light-panel').getBoundingClientRect()
    // With snapDOM the live panel is parked off the screen, and its slot stays.
    const slot = document.querySelector('.drag-light').firstElementChild.getBoundingClientRect()
    const pad = document.querySelector('.drag-light-pad')?.getBoundingClientRect()
    const left = slot.left + track.left - panel.left + thumb / 2
    const right = left + track.width - thumb
    Object.assign(window.__drag, { alone, left, right })
    const middle = slot.top + track.top - panel.top + track.height / 2
    return { slot: [slot.width, slot.height, panel.width, panel.height], panel: [slot.left, slot.right], left, right, middle, handY: pad ? pad.top + pad.height / 2 : middle }
  }, arm.alone === true, THUMB)
  assert.deepEqual(box.slot.slice(0, 2), box.slot.slice(2), 'the slot is as large as the panel')
  const client = await page.createCDPSession()
  const send = (type, x, buttons = 1) => client.send('Input.dispatchMouseEvent', { type, x, y: box.handY, button: buttons === 0 && type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 })
  return { context, page, client, errors, box, send }
}

/** A page that only decodes recorded images, so their memory never stalls the page under test. */
async function openReader(browser) {
  const page = await (await browser.createBrowserContext()).newPage()
  await page.setViewport(VIEWPORT)
  await page.evaluate(() => { window.requestAnimationFrame = () => 0 })
  await page.evaluate(installScreencastClock)
  return page
}

/** One drag across the slider and back, sent by the clock. `around` runs each sweep. */
async function drag({ page, send, box }, around = (sweep) => sweep()) {
  const sent = []
  const sweep = async (from, to) => {
    const start = performance.now()
    for (let done = 0; done < 1;) {
      // fixed-wait: a hand moves by the clock, whatever the page is doing
      await nextSend()
      done = Math.min(1, (performance.now() - start) / SWEEP_MS)
      sent.push(send('mouseMoved', from + (to - from) * (0.5 - Math.cos(Math.PI * done) / 2)))
    }
  }
  const rest = () => new Promise((resolve) => setTimeout(resolve, REST_MS))
  await page.evaluate(() => { window.__drag.inputs.length = 0 })
  await around(() => sweep(box.left, box.right))
  // fixed-wait: the hand rests at each end, so a late picture still reaches it
  await rest()
  await around(() => sweep(box.right, box.left))
  // fixed-wait: as above
  await rest()
  await Promise.all(sent)
  return page.evaluate(() => window.__drag.inputs.slice())
}

async function recordTrail(opened, arm, reader) {
  const { page, box, send } = opened
  const recorder = await createScreencastRecorder(page, { format: 'png', everyNthFrame: 1 })
  const context = { thumbRow: box.middle + 8, lightRow: box.middle - 30, left: box.panel[0] + 6, right: box.panel[1] - 6 }
  const frameNow = () => page.evaluate(() => window.__screencastClock.current())
  const record = async (act) => {
    await recorder.start()
    const from = await frameNow()
    const value = await act()
    const through = await frameNow()
    await framesPass(page, 6)
    const capture = await recorder.stop({ throughPageFrame: through, timeoutMs: 20_000 })
    const scored = await scoreScreencast(reader, capture, { context, createScorer: readPlaces })
    const images = scored.rows.filter((row) => row.pageFrame !== null && row.value !== null).map((row) => ({ frame: row.pageFrame, ...row.value }))
    const times = await page.evaluate((first, last) => Array.from({ length: last - first + 1 }, (_, i) => [first + i, window.__screencastClock.timeOf(first + i)]), from, through + 6)
    return { value, images, times: times.filter(([, time]) => time !== null), unreadable: scored.rows.length - images.length, through }
  }
  const holdAt = async (places) => {
    const held = await record(async () => {
      const marks = []
      for (const place of places) {
        await send('mouseMoved', place)
        await framesPass(page, SETTLE_FRAMES)
        marks.push({ place: arm.alone ? place : await page.evaluate(() => window.__drag.place), frame: await frameNow() })
      }
      return marks
    })
    return held.value.map(({ place, frame }) => {
      const { thumb, glow } = held.images.findLast((image) => image.frame <= frame)
      return { place, thumb, glow }
    })
  }
  const span = box.right - box.left
  await send('mouseMoved', box.left + 0.6 * span, 0)
  await send('mousePressed', box.left + 0.6 * span)
  const drags = []
  let known
  let check
  try {
    known = await holdAt(Array.from({ length: PLACES }, (_, i) => box.right - (span * i) / (PLACES - 1)))
    for (let i = 0; i < DRAGS; i++) {
      const { value: inputs, images, times, unreadable } = await record(() => drag(opened))
      drags.push({ inputs, images, times, unreadable })
    }
    check = await holdAt([0.23, 0.52, 0.81].map((share) => box.left + share * span))
  } finally {
    await recorder.dispose()
  }
  return { known, check, drags, paints: await paintsOf(page), light: arm.light === true, alone: arm.alone === true }
}

const paintsOf = (page) => page.evaluate(() => window.__munari?.stats().reduce((sum, source) => sum + source.paints, 0) ?? 0)

async function timeMain(opened) {
  const { page, client, box, send } = opened
  await client.send('Performance.enable')
  const metrics = async () => Object.fromEntries((await client.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]))
  await pressAtLeft(opened)
  const drags = []
  for (let i = 0; i < DRAGS; i++) {
    await page.evaluate(() => { for (const list of [window.__dragDraws, window.__dragCaptures, window.__dragUploads]) list.length = 0 })
    const read = async () => ({ metrics: await metrics(), frame: await page.evaluate(() => window.__drag.frame), paints: await paintsOf(page) })
    const total = { frames: 0, seconds: 0, taskMs: 0, scriptMs: 0, layoutMs: 0, paints: 0 }
    await drag(opened, async (sweep) => {
      const before = await read()
      await sweep()
      const after = await read()
      const spent = (...names) => names.reduce((sum, name) => sum + after.metrics[name] - before.metrics[name], 0)
      total.frames += after.frame - before.frame
      total.seconds += spent('Timestamp')
      total.taskMs += spent('TaskDuration') * 1000
      total.scriptMs += spent('ScriptDuration') * 1000
      total.layoutMs += spent('LayoutDuration', 'RecalcStyleDuration') * 1000
      total.paints += after.paints - before.paints
    })
    drags.push({
      ...total,
      ...(await page.evaluate(() => ({ draws: window.__dragDraws.slice(), captures: window.__dragCaptures.slice(), uploads: window.__dragUploads.slice() }))),
    })
  }
  await send('mouseReleased', box.left, 0)
  return { drags }
}

async function pressAtLeft({ page, box, send }) {
  await send('mouseMoved', box.left + 0.6 * (box.right - box.left), 0)
  await send('mousePressed', box.left + 0.6 * (box.right - box.left))
  await send('mouseMoved', box.left)
  await framesPass(page, SETTLE_FRAMES)
}

async function timeGpu(opened) {
  const { page, box, send } = opened
  await pressAtLeft(opened)
  const drags = []
  for (let i = 0; i < DRAGS; i++) {
    const read = () => page.evaluate(() => ({ frames: window.passTimer.frames, passMs: window.passTimer.passMs, untimed: window.passTimer.untimed, timed: window.passTimer.timed }))
    await page.waitForFunction(() => window.passTimer.pending === 0)
    const before = await read()
    await drag(opened)
    await page.waitForFunction(() => window.passTimer.pending === 0)
    const after = await read()
    assert.ok(after.timed && after.untimed === before.untimed, 'every render pass was timed')
    drags.push({ frames: after.frames - before.frames, passMs: after.passMs - before.passMs })
  }
  await send('mouseReleased', box.left, 0)
  return { drags }
}

const MEASURE = { trail: recordTrail, main: timeMain, gpu: timeGpu }

const { server, baseUrl, browser } = await openLab({ deviceScaleFactor: VIEWPORT.deviceScaleFactor, plugins: [sourcePatchPlugin('drag-light', sourcePatches)] })
const chrome = await browser.version()
const loads = []
try {
  const reader = await openReader(browser)
  for (const part of PARTS) {
    for (const arm of process.env.DRAG_LIGHT_REVERSE ? arms.toReversed() : arms) {
      if (arm.trailOnly && part !== 'trail') continue
      const opened = await openPage(browser, baseUrl, arm, part)
      try {
        const measured = await MEASURE[part](opened, arm, reader)
        assert.deepEqual(opened.errors, [], `${arm.name} threw nothing`)
        loads.push({ arm: arm.name, part, machineLoad: loadavg()[0], ...measured })
        console.log(`${part} ${arm.name}`)
      } finally {
        await opened.context.close()
      }
    }
  }
} finally {
  await browser.close()
  await server.close()
}
await mkdir(OUTPUT, { recursive: true })
const raw = { chrome, drags: DRAGS, viewport: VIEWPORT, loads }
await writeFile(path.join(OUTPUT, 'raw.json'), JSON.stringify(raw))
const { text, problems } = reportOf([raw])
console.log(text)
console.log(`raw: ${path.join(OUTPUT, 'raw.json')}`)
if (problems.length > 0) {
  console.error(`The measurement cannot be trusted:\n${problems.join('\n')}`)
  process.exitCode = 1
}
