// GPU pad transitions probe — every compositor frame of a padded
// `@petepetrash/munari/gpu` card across two changes: a switch from the default
// material to a custom one, and a chrome change while a card that sets
// `fadeCssShadow` is lifted.
//
// The laws under test: a custom material draws the box and a second draw lays
// the pad under it, so a switch to one keeps the old material until that draw
// can build, and no frame lacks the outline (decisions.md #97). A lifted card that fades its CSS shadow never
// shows that shadow at full weight, before, during or after a change to its
// chrome (decisions.md #103).
//
// Method: one browser at device scale 1, one page load per case and engine.
// Each case settles the card in the scene, records a screencast, makes its
// change 300 ms in, and keeps recording until RECORD_MS. The last frame
// before the change and the last frame recorded are the two settled
// pictures. Then:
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
// A pixel differs past TOLERANCE levels, and a frame matches a picture when
// at most MATCH_PX pixels differ.
//
// Limits: one machine; device scale 1; the screencast can skip compositor
// frames, so a single-frame fault can go unseen in one run.
//
//   STRICT_CAPABILITY=1 npm run probe:gpu-pad-transitions
//   GPT_ONLY=<regex over case names, such as material/native>

import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { BOX, openPadPage, PAD_PAGE, REGION } from './padPage.mjs'

const strict = process.env.STRICT_CAPABILITY === '1'
const only = new RegExp(process.env.GPT_ONLY ?? '.')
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const { server, origin, browser } = await openPadPage('gpu-pad-transitions-fixture', 1)

/** Screencast frames for RECORD_MS, with compositor time; `change` runs CHANGE_AT_MS in and returns the page's Date.now(). */
async function record(page, change) {
  const cdp = await page.createCDPSession()
  const frames = []
  cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
    frames.push({ data, at: metadata.timestamp * 1000 })
    try { await cdp.send('Page.screencastFrameAck', { sessionId }) } catch {}
  })
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
  await sleep(CHANGE_AT_MS)
  const changedAt = await change()
  await sleep(RECORD_MS - CHANGE_AT_MS)
  await cdp.send('Page.stopScreencast')
  await cdp.detach()
  return { frames, changedAt }
}

/** For each frame, the pixels of the region (or of the shadow band) that differ from each of two pictures. */
function classify(helper, frames, before, after, band) {
  return helper.evaluate(async (frames, before, after, region, box, band, from, to, tolerance) => {
    const load = async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = new OffscreenCanvas(region.width, region.height)
      const ctx = canvas.getContext('2d')
      ctx.drawImage(image, region.x, region.y, region.width, region.height, 0, 0, region.width, region.height)
      return ctx.getImageData(0, 0, region.width, region.height).data
    }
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
    const [b, a] = [await load(before), await load(after)]
    const rows = []
    for (const frame of frames) {
      const f = await load(frame)
      rows.push({ fromBefore: differ(f, b), fromAfter: differ(f, a) })
    }
    return { rows, settledApart: differ(b, a) }
  }, frames, before, after, REGION, BOX, band, SHADOW_FROM, SHADOW_TO, TOLERANCE)
}

const CASES = {
  material: { query: 'ink=1', lift: 0, band: false },
  'hover-rest': { query: 'ink=1', lift: 0, band: false },
  hover: { query: 'ink=1&fade=1', lift: LIFT, band: true, bandChanges: false },
  focus: { query: 'ink=1&fade=1', lift: LIFT, band: true, bandChanges: true },
  'hover-first-rest': { query: 'ink=outline-only', lift: 0, band: false },
  'hover-first': { query: 'ink=outline-only&fade=1', lift: LIFT, band: true, bandChanges: false },
  'hover-focus': { query: 'ink=outline-only&fade=1', lift: LIFT, band: false },
}

async function runCase(helper, name, engine) {
  const spec = CASES[name]
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`) })
  try {
    await page.goto(`${origin}${PAD_PAGE}?${spec.query}&engine=${engine}`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.gpuPad?.renderer !== null, { timeout: 30_000 })
    if (strict && engine === 'native') assert.ok(await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype), 'STRICT_CAPABILITY=1 requires drawElementImage')
    await sleep(SETTLE_MS)
    await page.evaluate(() => window.gpuPad.enter())
    await page.waitForFunction(() => window.gpuPad.shownAt !== null, { timeout: 15_000 })
    await page.evaluate((lift) => { window.gpuPad.lift = lift; window.gpuPad.redraw() }, spec.lift)
    await sleep(SETTLE_MS)
    const { frames, changedAt } = await record(page, () => page.evaluate((name) => {
      const at = Date.now()
      if (name === 'material') window.gpuPad.setMaterial('custom')
      else window.gpuPad.setChrome(name === 'focus' ? 'focus' : 'hover')
      if (name === 'hover-focus') window.gpuPad.afterNextCardPaint(() => window.gpuPad.setChrome('hover focus'))
      return at
    }, name))
    const prior = frames.filter((frame) => frame.at < changedAt).at(-1)
    const later = frames.filter((frame) => frame.at >= changedAt)
    assert.ok(prior && later.length, `${name}/${engine}: ${frames.length} frames, none on one side of the change`)
    if (dumpDir) {
      const dir = path.join(dumpDir, `${name}-${engine}`)
      mkdirSync(dir, { recursive: true })
      writeFileSync(path.join(dir, 'prior.png'), Buffer.from(prior.data, 'base64'))
      later.forEach((frame, i) => writeFileSync(path.join(dir, `${String(i).padStart(2, '0')}-${Math.round(frame.at - changedAt)}ms.png`), Buffer.from(frame.data, 'base64')))
    }
    const { rows, settledApart } = await classify(helper, later.map((frame) => frame.data), prior.data, later.at(-1).data, spec.band)
    assert.deepEqual(errors, [], `${name}/${engine}: ${errors.join('; ')}`)
    return { settledApart, rows: rows.map((row, i) => ({ at: Math.round(later[i].at - changedAt), ...row })) }
  } finally {
    await page.close()
  }
}

const failures = []
let ran = 0
try {
  const warm = await browser.newPage()
  await warm.goto(`${origin}${PAD_PAGE}`, { waitUntil: 'load' })
  await sleep(3000)
  await warm.close()
  const helper = await browser.newPage()
  for (const name of Object.keys(CASES)) for (const engine of ['native', 'snapdom']) {
    const id = `${name}/${engine}`
    if (!only.test(id)) continue
    ran++
    const { settledApart, rows } = await runCase(helper, name, engine)
    const spec = CASES[name]
    const before = failures.length
    const between = rows.filter((row) => row.fromBefore > MATCH_PX && row.fromAfter > MATCH_PX)
    if (!spec.band && settledApart === 0) failures.push(`${id}: the change drew nothing, so the case tests nothing`)
    if (spec.band && !spec.bandChanges && settledApart > MATCH_PX) failures.push(`${id}: the settled bands differ in ${settledApart} px, so the CSS shadow shows after the change`)
    if (between.length) failures.push(`${id}: ${between.length} of ${rows.length} frames match neither settled picture, from ${between[0].at} to ${between.at(-1).at} ms`)
    console.log(`${failures.length > before ? 'FAIL' : 'ok  '} ${id}: settled pictures differ in ${settledApart} px; ${rows.length} frames: ${rows.map((row) => `${row.at}ms ${row.fromBefore}/${row.fromAfter}`).join(', ')}`)
  }
} finally {
  await browser.close()
  await server.close()
}
console.log(`[gpu-pad-transitions] ${ran} cases, ${failures.length} failing${failures.length ? `:\n  ${failures.join('\n  ')}` : ''}`)
if (ran === 0) throw new Error('gpu-pad-transitions: no case ran')
process.exitCode = failures.length ? 1 : 0
