// GPU pad transitions probe — every page frame of a padded
// `@petepetrash/munari/gpu` card across two changes: a switch from the default
// material to a custom one, and a chrome change while a card that sets
// `fadeCssShadow` is lifted. Its slide cases also run on the root binding's
// card.
//
// The laws under test: a custom material draws the box and a second draw lays
// the pad under it, so a switch to one keeps the old material until that draw
// can build, and no frame lacks the outline (decisions.md #97). A lifted card that fades its CSS shadow never
// shows that shadow at full weight, before, during or after a change to its
// chrome (decisions.md #103).
//
// Method: one browser at device scale 1, one page load per case and engine.
// Each case settles the card in the scene, then records on the platform
// recorder (BeginFrame control on Linux, a screencast with a page clock strip
// on macOS): the change comes CHANGE_AT_MS in, and the recording runs to
// RECORD_MS. Each image names the page frame it shows. The last image showing
// a page frame before the change and the last image recorded are the two
// settled pictures; the images after the change are the frames judged. The
// recording must show every page frame from before the change to the end
// (instruments/recordPageFrames.mjs). A recording that skips one is refused
// and made again, up to RECORD_ATTEMPTS times, and then the probe fails. Then:
// - "hover-rest" restyles the card at rest with a larger shadow, which grows
//   the pad. Every frame must match one of the two settled pictures.
// - "material" switches the ink card to registry/materials/vignette. Every
//   frame must match one of the two settled pictures; a frame that matches
//   neither draws something no settled state draws.
// - "hover" and "focus" lift the fading ink card by LIFT CSS px, where the
//   CSS shadow's weight is 0, then restyle it: a larger shadow, which grows
//   the pad, or another outline colour. In the band between SHADOW_FROM px
//   outside the box and the pad's edge only the CSS shadow and the cast
//   shadow draw. Every frame's band must match one of the two settled
//   pictures' bands, both faded. "hover" changes only the CSS shadow, so its
//   two settled bands must match each other; a band that changed shows that
//   shadow at some weight. "focus" changes the outline, which the band holds.
// - "hover-first-rest" gives a card at rest with no CSS shadow its first.
//   The pad grows from the outline's 5 px to the shadow's 64 px. Every frame
//   must match one of the two settled pictures.
// - "hover-first" lifts a fading card with no CSS shadow and gives it its
//   first, so the change lands while the twins' module loads in that page.
//   Like "hover", its settled bands must match and every frame's band must
//   match one of them.
// - "hover-focus" does what "hover-first" does, then changes the outline
//   colour in the first frame after the hover's paint, while the card holds
//   its previous paint for the new pad. Every frame of the whole region must
//   match one of the two settled pictures, which must differ by the outline.
//   A hold that ended with the twins restyled to the later chrome drew the
//   full CSS shadow for one or two frames (35,221 px off the first picture,
//   both engines, m2, 2026-12-11).
// - "slide" moves a card's hard shadow from 8 to 120 px right of its box and
//   widens a red bar inside the card from 8 to 120 px, through one 300 ms
//   linear transition at rest, so the pad grows on every capture during it.
//   Both are read from the same image, so in every frame the shadow must
//   reach as far past the box as the bar is wide, to within SLIDE_PX, or on
//   snapDOM to within one frame of the slide (SLIDE_FRAME_PX). A shadow that
//   falls shorter is clipped at a pad too small for the paint. Both must
//   start at 8 px and end at 120 px.
// - "slide-root" runs "slide" on the root binding's card (`rootFixture.tsx`).
//   A part republished for its new chrome took the motion hold again, which
//   paused the transition 33 ms in, and the card stayed at 20 px (m2,
//   2026-12-11; decisions.md #66).
// A pixel differs past TOLERANCE levels, and a frame matches a picture when
// at most MATCH_PX pixels differ. Times are page-clock ms from the change.
//
// Limits: one machine; device scale 1; a change the compositor makes between
// page frames is judged only in the images that happen to show it. The region
// starts below the page clock strip, so its top 16 px are not judged.
//
//   STRICT_CAPABILITY=1 npm run probe:gpu-pad-transitions
//   GPT_ONLY=<regex over case names, such as material/native>
//   GPT_DUMP=<folder> writes the pictures each case judged as PNG files
//   GPT_FAULT=drop-frame  records no image of one page frame, which must fail the probe
//   GPT_STEPPER=<n> runs each /gpu case on frameloop="manual", stepped n times
//     in each page frame, so a wait counted in canvas frames ends sooner than
//     one counted in page frames (decisions.md #60); the root case is skipped

import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { platformRecorder } from '../handoff-fidelity/recorders.mjs'
import { CLOCK_CLEAR_Y, recordPageFrames, recordWithRetries, requireClearOfClock } from '../recordPageFrames.mjs'
import { BOX, openPadPage, PAD_PAGE, REGION, ROOT_PAD_PAGE } from './padPage.mjs'

const strict = process.env.STRICT_CAPABILITY === '1'
const only = new RegExp(process.env.GPT_ONLY ?? '.')
const stepper = Number(process.env.GPT_STEPPER ?? 0)
const dumpDir = process.env.GPT_DUMP
// The outline reaches 5 px outside the box (2 px wide at offset 3); the hover
// shadow's pad reaches 64 px.
const SHADOW_FROM = 8
const SHADOW_TO = 64
const LIFT = 60
const TOLERANCE = 2
const MATCH_PX = 0
const CHANGE_AT_MS = 300
const RECORD_MS = 2000
const SETTLE_MS = 1500
// Page frames recorded after the last one the drive waits for.
const FRAMES_AFTER = 4
// The clock strip sits in REGION's top rows, so the judged region starts below it.
const JUDGED_Y = Math.max(REGION.y, CLOCK_CLEAR_Y)
const JUDGED = { ...REGION, y: JUDGED_Y, height: REGION.height - (JUDGED_Y - REGION.y) }
const SLIDE_FROM = 8
const SLIDE_TO = 120
const SLIDE_PX = 1
// snapDOM reads the root's box-shadow one display frame before the bar's
// width (m2, 2026-12-11: 5.9 to 6.6 px short at 373 px/s, at fractional
// positions a whole-px pad cannot cut), so on snapDOM the shadow may trail
// the bar by one 60 Hz frame of the 300 ms slide (decisions.md #97).
const SLIDE_MS = 300
const SLIDE_FRAME_PX = ((SLIDE_TO - SLIDE_FROM) * (1000 / 60)) / SLIDE_MS

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const recorder = platformRecorder()
const { server, origin, browser } = await openPadPage('gpu-pad-transitions-fixture', 1, (args) => recorder.launch(args))

// Runs in the page: serialized, so it reads no module scope. Keeps the region of
// every image and, once all are in, counts for each frame after the change the
// pixels (all of the region, or only the shadow band) that differ from the
// last image showing a page frame before the change and from the last image.
// An image equal to the one before it shares its pixels.
function createPictureScorer(_reference, { region, box, band, from, to, tolerance, changeFrame, changeTime }) {
  const entries = []
  const clock = () => window.__screencastClock
  return {
    inspect(image, frame) {
      if (image.width !== innerWidth || image.height !== innerHeight) throw new Error(`A recorded image is ${image.width} x ${image.height} px on a ${innerWidth} x ${innerHeight} page`)
      const { data } = image.ctx.getImageData(region.x, region.y, region.width, region.height)
      const previous = entries.at(-1)
      const repeated = previous !== undefined && previous.data.every((value, i) => value === data[i])
      const time = frame.pageFrame === null ? null : clock().timeOf(frame.pageFrame)
      entries.push({ index: frame.index, pageFrame: frame.pageFrame, time, data: repeated ? previous.data : data })
      return null
    },
    summarize() {
      const outside = (x, y) => Math.max(box.left - x - 0.5, x + 0.5 - box.right, box.top - y - 0.5, y + 0.5 - box.bottom)
      const counted = (x, y) => !band || (outside(x, y) > from && outside(x, y) < to)
      const differ = (a, b) => {
        let n = 0
        for (let y = 0; y < region.height; y++) for (let x = 0; x < region.width; x++) {
          if (!counted(x + region.x, y + region.y)) continue
          const i = (y * region.width + x) * 4
          if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > tolerance) n++
        }
        return n
      }
      const prior = entries.findLast((entry) => entry.pageFrame !== null && entry.pageFrame <= changeFrame)
      const last = entries.findLast((entry) => entry.pageFrame !== null)
      if (prior === undefined || last === undefined) return null
      const rows = entries
        .filter((entry) => entry.pageFrame !== null && entry.pageFrame > changeFrame)
        .map((entry) => ({ index: entry.index, pageFrame: entry.pageFrame, at: Math.round(entry.time - changeTime), fromBefore: differ(entry.data, prior.data), fromAfter: differ(entry.data, last.data) }))
      return { priorIndex: prior.index, lastIndex: last.index, rows, settledApart: differ(prior.data, last.data) }
    },
  }
}

// Runs in the page: serialized, so it reads no module scope. Reads, in every
// image, how far the slide card's shadow reaches right of its box and how wide
// its bar is, in CSS px, each summed from the coverage of one row so a partly
// covered pixel counts in part.
function createSlideScorer(_reference, { box, changeFrame, changeTime }) {
  const entries = []
  const clock = () => window.__screencastClock
  // The page is #f4f4f4 (green 244) and the shadow #111 (17); the card is
  // white (255) and the bar #dc2626 (38).
  const reach = (ctx, x, y, width, from, to) => {
    const { data } = ctx.getImageData(x, y, width, 1)
    let sum = 0
    for (let i = 0; i < width; i++) sum += Math.min(1, Math.max(0, (from - data[i * 4 + 1]) / (from - to)))
    return Math.round(sum * 10) / 10
  }
  return {
    inspect(image, frame) {
      if (image.width !== innerWidth || image.height !== innerHeight) throw new Error(`A recorded image is ${image.width} x ${image.height} px on a ${innerWidth} x ${innerHeight} page`)
      const time = frame.pageFrame === null ? null : clock().timeOf(frame.pageFrame)
      const shadow = reach(image.ctx, box.right, Math.round((box.top + box.bottom) / 2), 160, 244, 17)
      const bar = reach(image.ctx, box.left + 8, box.bottom - 20, 152, 255, 38)
      entries.push({ index: frame.index, pageFrame: frame.pageFrame, time, shadow, bar })
      return null
    },
    summarize() {
      const prior = entries.findLast((entry) => entry.pageFrame !== null && entry.pageFrame <= changeFrame)
      if (prior === undefined) return null
      const rows = entries
        .filter((entry) => entry.pageFrame !== null && entry.pageFrame > changeFrame)
        .map((entry) => ({ index: entry.index, pageFrame: entry.pageFrame, at: Math.round(entry.time - changeTime), shadow: entry.shadow, bar: entry.bar }))
      return { priorIndex: prior.index, prior: { shadow: prior.shadow, bar: prior.bar }, rows }
    },
  }
}

const CASES = {
  material: { query: 'ink=1', lift: 0, band: false },
  'hover-rest': { query: 'ink=1', lift: 0, band: false },
  hover: { query: 'ink=1&fade=1', lift: LIFT, band: true, bandChanges: false },
  focus: { query: 'ink=1&fade=1', lift: LIFT, band: true, bandChanges: true },
  'hover-first-rest': { query: 'ink=outline-only', lift: 0, band: false },
  'hover-first': { query: 'ink=outline-only&fade=1', lift: LIFT, band: true, bandChanges: false },
  'hover-focus': { query: 'ink=outline-only&fade=1', lift: LIFT, band: false },
  slide: { query: 'slide=1', lift: 0, band: false, slide: true },
  'slide-root': { query: '', lift: 0, band: false, slide: true, root: true },
}

async function runCase(name, engine) {
  const spec = CASES[name]
  const opened = await recorder.openPage(browser)
  const { page } = opened
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`) })
  try {
    await page.goto(`${origin}${spec.root ? ROOT_PAD_PAGE : PAD_PAGE}?${spec.query}&engine=${engine}${stepper > 0 ? `&stepper=${stepper}` : ''}`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.gpuPad?.renderer !== null, { timeout: 30_000 })
    if (strict && engine === 'native') assert.ok(await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype), 'STRICT_CAPABILITY=1 requires drawElementImage')
    await sleep(SETTLE_MS)
    await page.evaluate(() => window.gpuPad.enter())
    await page.waitForFunction(() => window.gpuPad.shownAt !== null, { timeout: 15_000 })
    await page.evaluate((lift) => { window.gpuPad.lift = lift; window.gpuPad.redraw() }, spec.lift)
    await sleep(SETTLE_MS)
    requireClearOfClock(JUDGED, `${name}/${engine}`)
    const recording = await recordPageFrames(opened, {
      framesAfter: FRAMES_AFTER,
      dropMiddlePageFrame: process.env.GPT_FAULT === 'drop-frame',
      pageErrors: errors,
      async drive() {
        await sleep(CHANGE_AT_MS)
        const change = await page.evaluate((name) => {
          const clock = window.__screencastClock
          const frame = clock.current()
          const time = Number(document.timeline.currentTime)
          if (name === 'material') window.gpuPad.setMaterial('custom')
          else window.gpuPad.setChrome(name === 'focus' ? 'focus' : name.startsWith('slide') ? 'slide' : 'hover')
          if (name === 'hover-focus') window.gpuPad.afterNextCardPaint(() => window.gpuPad.setChrome('hover focus'))
          return { frame, time }
        }, name)
        await sleep(RECORD_MS - CHANGE_AT_MS)
        return change
      },
      scorerFor: (change) => spec.slide
        ? { context: { box: BOX, changeFrame: change.frame, changeTime: change.time }, createScorer: createSlideScorer }
        : {
            context: { region: JUDGED, box: BOX, band: spec.band, from: SHADOW_FROM, to: SHADOW_TO, tolerance: TOLERANCE, changeFrame: change.frame, changeTime: change.time },
            createScorer: createPictureScorer,
          },
    })
    const { summary } = recording
    assert.ok(summary !== null, `${name}/${engine}: no image showed a page frame before the change`)
    const judged = new Set(recording.rows.map((row) => row.index))
    const rows = summary.rows.filter((row) => judged.has(row.index))
    assert.ok(rows.length, `${name}/${engine}: no recorded page frame after the change`)
    if (spec.slide) {
      assert.deepEqual(errors, [], `${name}/${engine}: ${errors.join('; ')}`)
      return { slide: { prior: summary.prior, rows }, span: [recording.startFrame, recording.endFrame] }
    }
    if (dumpDir) {
      const dir = path.join(dumpDir, `${name}-${engine}`)
      mkdirSync(dir, { recursive: true })
      const png = (index) => Buffer.from(recording.capture.frames.find((frame) => frame.index === index).data, 'base64')
      writeFileSync(path.join(dir, 'prior.png'), png(summary.priorIndex))
      rows.forEach((row, i) => writeFileSync(path.join(dir, `${String(i).padStart(2, '0')}-${row.at}ms.png`), png(row.index)))
    }
    assert.deepEqual(errors, [], `${name}/${engine}: ${errors.join('; ')}`)
    return { settledApart: summary.settledApart, rows, span: [recording.startFrame, recording.endFrame] }
  } finally {
    await opened.close()
  }
}

const failures = []
let ran = 0
try {
  const warm = await recorder.openPage(browser)
  try {
    await warm.page.goto(`${origin}${PAD_PAGE}`, { waitUntil: 'load' })
    await sleep(3000)
  } finally {
    await warm.close()
  }
  for (const name of Object.keys(CASES)) for (const engine of ['native', 'snapdom']) {
    const id = `${name}/${engine}`
    if (!only.test(id) || (stepper > 0 && CASES[name].root)) continue
    ran++
    const { value: result, refusals } = await recordWithRetries(id, () => runCase(name, engine))
    const spec = CASES[name]
    const before = failures.length
    const { span } = result
    if (result.slide) {
      const { prior, rows } = result.slide
      const trail = engine === 'snapdom' ? SLIDE_FRAME_PX + SLIDE_PX : SLIDE_PX
      const short = rows.filter((row) => row.bar - row.shadow > trail)
      const apart = (row, reach) => Math.abs(row.shadow - reach) > SLIDE_PX || Math.abs(row.bar - reach) > SLIDE_PX
      if (apart(prior, SLIDE_FROM)) failures.push(`${id}: before the change the shadow reaches ${prior.shadow} px and the bar is ${prior.bar} px, not ${SLIDE_FROM}`)
      if (apart(rows.at(-1), SLIDE_TO)) failures.push(`${id}: after the change the shadow reaches ${rows.at(-1).shadow} px and the bar is ${rows.at(-1).bar} px, not ${SLIDE_TO}`)
      if (short.length) failures.push(`${id}: in ${short.length} of ${rows.length} frames the shadow falls short of the bar, from ${short[0].at} to ${short.at(-1).at} ms`)
      console.log(`${failures.length > before ? 'FAIL' : 'ok  '} ${id}: page frames ${span[0]} to ${span[1]}, ${refusals} refused recordings; ${rows.length} frames (shadow/bar px): ${rows.map((row) => `${row.at}ms ${row.shadow}/${row.bar}`).join(', ')}`)
      continue
    }
    const { settledApart, rows } = result
    const between = rows.filter((row) => row.fromBefore > MATCH_PX && row.fromAfter > MATCH_PX)
    if (!spec.band && settledApart === 0) failures.push(`${id}: the change drew nothing, so the case tests nothing`)
    if (spec.band && !spec.bandChanges && settledApart > MATCH_PX) failures.push(`${id}: the settled bands differ in ${settledApart} px, so the CSS shadow shows after the change`)
    if (between.length) failures.push(`${id}: ${between.length} of ${rows.length} frames match neither settled picture, from ${between[0].at} to ${between.at(-1).at} ms`)
    console.log(`${failures.length > before ? 'FAIL' : 'ok  '} ${id}: settled pictures differ in ${settledApart} px; page frames ${span[0]} to ${span[1]}, ${refusals} refused recordings; ${rows.length} frames: ${rows.map((row) => `${row.at}ms ${row.fromBefore}/${row.fromAfter}`).join(', ')}`)
  }
} finally {
  await browser.close()
  await server.close()
}
console.log(`[gpu-pad-transitions] ${ran} cases, ${failures.length} failing${failures.length ? `:\n  ${failures.join('\n  ')}` : ''}`)
if (ran === 0) throw new Error('gpu-pad-transitions: no case ran')
process.exitCode = failures.length ? 1 : 0