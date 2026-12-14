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
//   Every frame's band must match one of its settled bands. Its settled band
//   after the change must match the band of a reference page whose hover
//   shadow is transparent (`hover=clear`). Both are drawn at the shadow's
//   pad, so a band that differs shows that shadow at some weight. Compared
//   with its own band before the change, at the outline's smaller pad, the
//   lifted outline's edge moved by up to 5 levels on SwiftShader: 382 px on
//   the hosted runner, 17 px on m2 (2026-12-13).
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
//   reach as far past the box as the bar is wide, to within SLIDE_PX. A
//   shadow that falls shorter is clipped at a pad too small for the paint,
//   or read at another moment than the bar: snapDOM read the shadow a frame
//   before the bar while a frame stood between its clone and its layout read,
//   8.9 px short on the hosted runner (2026-12-13, decisions.md #62). Both
//   must start at 8 px and end at 120 px.
// - "slide-root" runs "slide" on the root binding's card (`rootFixture.tsx`).
//   A part republished for its new chrome took the motion hold again, which
//   paused the transition 33 ms in, and the card stayed at 20 px (m2,
//   2026-12-11; decisions.md #66).
// - "slide-live" runs "slide" with `refresh="live"`, and "slide-root-live"
//   runs "slide-root" with the part's `live`. On native each must also move
//   the bar on every page frame of the slide. A pad cut from the shadow's
//   current value moved on every capture, and each move held the paint, so
//   the bar stood still for two of every three frames and the shadow fell
//   4 to 5 px short of it (m2, 2026-12-13; decisions.md #97).
// - "reverse-live" and "reverse-root-live" turn "slide-live" and
//   "slide-root-live" back REVERSE_AT_MS into the slide. The reversed
//   transition starts from the current value, about 64 px, and the pad
//   shrinks when it ends. A shrink that held the paint as a growth does left
//   the card at 14.2 px for 3 frames at the end, instead of 8 px
//   (decisions.md #97).
// - "overshoot-live" eases "slide-live" with cubic-bezier(0.3, 1.8, 0.6, 1),
//   which carries both to 139.8 px before they settle at 120 px. A pad sized
//   from the keyframes clipped the shadow at 120 px.
// - "custom-live" draws "slide-live" from a custom property that the page
//   body transitions. The card itself runs no animation, so a pad sized from
//   its keyframes followed the current value and moved on every capture. The
//   body's transition fires no event inside the card, so a snapDOM card that
//   listened there alone kept its 8 px picture after it ended (m2,
//   2026-12-13; `ancestorMotion.ts`).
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
//   GPT_FAULT=static-reach  pads for the shadow's current value only, not its
//     transition's keyframes, which must fail slide-live and slide-root-live
//   GPT_FAULT=shrink-hold  holds a shrinking pad's paint as a growing pad's
//     is held, which must fail reverse-live and reverse-root-live
//   GPT_FAULT=overshoot  reads no easing past the keyframes, which must fail
//     overshoot-live
//   GPT_FAULT=custom  samples no animation of a custom property, which must
//     fail custom-live
//   GPT_FAULT=shadow-weight  subtracts only half of a lifted card's CSS shadow,
//     which must fail hover and hover-first
//   GPT_STEPPER=<n> runs each /gpu case on frameloop="manual", stepped n times
//     in each page frame, so a wait counted in canvas frames ends sooner than
//     one counted in page frames (decisions.md #60); the root case is skipped

import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { platformRecorder } from '../handoff-fidelity/recorders.mjs'
import { CLOCK_CLEAR_Y, recordPageFrames, recordWithRetries, requireClearOfClock } from '../recordPageFrames.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { BOX, openPadPage, PAD_PAGE, REGION, ROOT_PAD_PAGE } from './padPage.mjs'
import { sourcePatches } from './sourcePatches.mjs'
import { createPictureScorer, createSlideScorer } from './transitionScorers.mjs'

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
// The reverse cases turn the slide back halfway through, from about 64 px.
const REVERSE_AT_MS = 150

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const recorder = platformRecorder()
const fault = process.env.GPT_FAULT
const FAULTS = ['drop-frame', 'static-reach', 'shrink-hold', 'overshoot', 'custom', 'shadow-weight']
assert.ok(fault === undefined || FAULTS.includes(fault), `GPT_FAULT=${fault} is not a fault this probe knows`)
const { server, origin, browser } = await openPadPage('gpu-pad-transitions-fixture', 1, (args) => recorder.launch(args), [sourcePatchPlugin('gpu-pad-transitions', sourcePatches, () => ({ fault }))])

const CASES = {
  material: { query: 'ink=1', lift: 0, band: false },
  'hover-rest': { query: 'ink=1', lift: 0, band: false },
  hover: { query: 'ink=1&fade=1', lift: LIFT, band: true, bandChanges: false },
  focus: { query: 'ink=1&fade=1', lift: LIFT, band: true, bandChanges: true },
  'hover-first-rest': { query: 'ink=outline-only', lift: 0, band: false },
  'hover-first': { query: 'ink=outline-only&fade=1', lift: LIFT, band: true, bandChanges: false, reference: 'hover=clear' },
  'hover-focus': { query: 'ink=outline-only&fade=1', lift: LIFT, band: false },
  slide: { query: 'slide=1', lift: 0, band: false, slide: true },
  'slide-root': { query: '', lift: 0, band: false, slide: true, root: true },
  'slide-live': { query: 'slide=1&refresh=live', lift: 0, band: false, slide: true, everyFrame: true },
  'slide-root-live': { query: 'live=1', lift: 0, band: false, slide: true, root: true, everyFrame: true },
  'reverse-live': { query: 'slide=1&refresh=live', lift: 0, band: false, slide: true, everyFrame: true, reverseAt: REVERSE_AT_MS },
  'reverse-root-live': { query: 'live=1', lift: 0, band: false, slide: true, root: true, everyFrame: true, reverseAt: REVERSE_AT_MS },
  'overshoot-live': { query: 'slide=overshoot&refresh=live', lift: 0, band: false, slide: true, everyFrame: true },
  'custom-live': { query: 'slide=custom&refresh=live', lift: 0, band: false, slide: true, everyFrame: true },
}

async function runCase(name, engine, { query = CASES[name].query, reference = null } = {}) {
  const spec = CASES[name]
  const opened = await recorder.openPage(browser)
  const { page } = opened
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`) })
  try {
    await page.goto(`${origin}${spec.root ? ROOT_PAD_PAGE : PAD_PAGE}?${query}&engine=${engine}${stepper > 0 ? `&stepper=${stepper}` : ''}`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.gpuPad !== undefined && window.gpuPad.renderer !== null, { timeout: 30_000 })
    if (strict && engine === 'native') assert.ok(await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype), 'STRICT_CAPABILITY=1 requires drawElementImage')
    await sleep(SETTLE_MS)
    await page.evaluate(() => window.gpuPad.enter())
    await page.waitForFunction(() => window.gpuPad.shownAt !== null, { timeout: 15_000 })
    await page.evaluate((lift) => { window.gpuPad.lift = lift; window.gpuPad.redraw() }, spec.lift)
    await sleep(SETTLE_MS)
    requireClearOfClock(JUDGED, `${name}/${engine}`)
    const recording = await recordPageFrames(opened, {
      framesAfter: FRAMES_AFTER,
      dropMiddlePageFrame: fault === 'drop-frame',
      pageErrors: errors,
      async drive() {
        await sleep(CHANGE_AT_MS)
        const change = await page.evaluate((name, slides, reverseAt) => {
          const clock = window.__screencastClock
          const frame = clock.current()
          const time = Number(document.timeline.currentTime)
          if (name === 'material') window.gpuPad.setMaterial('custom')
          else window.gpuPad.setChrome(name === 'focus' ? 'focus' : slides ? 'slide' : 'hover')
          if (name === 'hover-focus') window.gpuPad.afterNextCardPaint(() => window.gpuPad.setChrome('hover focus'))
          if (reverseAt) setTimeout(() => window.gpuPad.setChrome(null), reverseAt)
          return { frame, time }
        }, name, Boolean(spec.slide), spec.reverseAt ?? 0)
        await sleep(RECORD_MS - CHANGE_AT_MS)
        return change
      },
      scorerFor: (change) => {
        if (spec.slide) return { context: { box: BOX, changeFrame: change.frame, changeTime: change.time }, createScorer: createSlideScorer }
        const scorer = {
          context: { region: JUDGED, box: BOX, band: spec.band, from: SHADOW_FROM, to: SHADOW_TO, tolerance: TOLERANCE, changeFrame: change.frame, changeTime: change.time },
          createScorer: createPictureScorer,
        }
        if (reference !== null) scorer.reference = { kind: 'image', encoding: 'png', data: reference }
        return scorer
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
    const last = recording.capture.frames.find((frame) => frame.index === summary.lastIndex)
    assert.ok(last, `${name}/${engine}: the last image is missing from the recording`)
    return { settledApart: summary.settledApart, referenceApart: summary.referenceApart, lastImage: last.data, rows, span: [recording.startFrame, recording.endFrame] }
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
    const spec = CASES[name]
    const reference = spec.reference ? (await recordWithRetries(`${id} reference`, () => runCase(name, engine, { query: `${spec.query}&${spec.reference}` }))).value.lastImage : null
    const { value: result, refusals } = await recordWithRetries(id, () => runCase(name, engine, { reference }))
    const before = failures.length
    const { span } = result
    if (result.slide) {
      const { prior, rows } = result.slide
      const short = rows.filter((row) => row.bar - row.shadow > SLIDE_PX)
      const apart = (row, reach) => Math.abs(row.shadow - reach) > SLIDE_PX || Math.abs(row.bar - reach) > SLIDE_PX
      if (apart(prior, SLIDE_FROM)) failures.push(`${id}: before the change the shadow reaches ${prior.shadow} px and the bar is ${prior.bar} px, not ${SLIDE_FROM}`)
      const end = spec.reverseAt ? SLIDE_FROM : SLIDE_TO
      if (apart(rows.at(-1), end)) failures.push(`${id}: after the change the shadow reaches ${rows.at(-1).shadow} px and the bar is ${rows.at(-1).bar} px, not ${end}`)
      if (short.length) failures.push(`${id}: in ${short.length} of ${rows.length} frames the shadow falls short of the bar, from ${short[0].at} to ${short.at(-1).at} ms`)
      if (spec.everyFrame && engine === 'native') {
        const sliding = rows.filter((row) => row.bar > SLIDE_FROM + SLIDE_PX && row.bar < SLIDE_TO - SLIDE_PX)
        // The reversed transition starts at the value it turns at, so a frame
        // may show that value twice: the root binding's card showed 57.8 px
        // twice at the turn (m2, 2026-12-13).
        const turn = spec.reverseAt ? sliding.reduce((most, row, i) => (row.bar > sliding[most].bar ? i : most), 0) : -1
        const stalled = sliding.filter((row, i) => i > 0 && i !== turn + 1 && row.bar === sliding[i - 1].bar)
        if (sliding.length < 2) failures.push(`${id}: ${sliding.length} frames showed the bar between ${SLIDE_FROM} and ${SLIDE_TO} px, so the slide drew no motion`)
        if (stalled.length) failures.push(`${id}: in ${stalled.length} of ${sliding.length} frames of the slide the bar did not move, from ${stalled[0].at} to ${stalled.at(-1).at} ms`)
      }
      console.log(`${failures.length > before ? 'FAIL' : 'ok  '} ${id}: page frames ${span[0]} to ${span[1]}, ${refusals} refused recordings; ${rows.length} frames (shadow/bar px): ${rows.map((row) => `${row.at}ms ${row.shadow}/${row.bar}`).join(', ')}`)
      continue
    }
    const { settledApart, referenceApart, rows } = result
    const between = rows.filter((row) => row.fromBefore > MATCH_PX && row.fromAfter > MATCH_PX)
    if (!spec.band && settledApart === 0) failures.push(`${id}: the change drew nothing, so the case tests nothing`)
    if (spec.band && !spec.bandChanges && spec.reference && referenceApart > MATCH_PX) failures.push(`${id}: the settled band differs from the reference page's in ${referenceApart} px, so the CSS shadow shows after the change`)
    if (spec.band && !spec.bandChanges && !spec.reference && settledApart > MATCH_PX) failures.push(`${id}: the settled bands differ in ${settledApart} px, so the CSS shadow shows after the change`)
    if (between.length) failures.push(`${id}: ${between.length} of ${rows.length} frames match neither settled picture, from ${between[0].at} to ${between.at(-1).at} ms`)
    console.log(`${failures.length > before ? 'FAIL' : 'ok  '} ${id}: settled pictures differ in ${settledApart} px${spec.reference ? `, the reference page's in ${referenceApart} px` : ''}; page frames ${span[0]} to ${span[1]}, ${refusals} refused recordings; ${rows.length} frames: ${rows.map((row) => `${row.at}ms ${row.fromBefore}/${row.fromAfter}`).join(', ')}`)
  }
} finally {
  await browser.close()
  await server.close()
}
console.log(`[gpu-pad-transitions] ${ran} cases, ${failures.length} failing${failures.length ? `:\n  ${failures.join('\n  ')}` : ''}`)
if (ran === 0) throw new Error('gpu-pad-transitions: no case ran')
process.exitCode = failures.length ? 1 : 0
