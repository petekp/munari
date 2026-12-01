// refraction-arriving gate — is the page you are arriving at really live,
// really the only thing on the sheet at the end of the crossing, and really
// handed back to the browser once it lands?
//
// The refraction scene runs on `@petepetrash/munari/gpu`: one sheet of glass
// shows two documents, and at most one of them is presented at a time. While
// the drop is open neither is, and the arriving document is a live capture the
// shader samples by handle. The runtime marks the leaving document's page slot
// `[data-gpu-page-slot]` and hides it while the scene presents; it never sets
// the core binding's `data-munari-source-host`, and its live nodes sit in a
// parked capture subtree, away from where they are drawn (decisions/lab.md).
// Three claims hold the scene up, and all three fail silently:
//
//   1. The arriving document keeps painting while it is only being
//      sampled. If its capture stalls, the sheet still draws — it just
//      shows a picture. Nothing errors, and a still page looks correct.
//   2. At the end of the crossing the sheet is the ARRIVING document and
//      nothing else. A transmission that never reaches 1 leaves the
//      leaving page faintly on top forever, which reads as a soft mix
//      rather than a bug.
//   3. At t = 1 the crossing has LANDED: nothing is drawn over the holder,
//      and the arriving document is ordinary DOM the browser hit-tests,
//      focuses and selects. A scene that lifts and never lands looks
//      identical in a screenshot.
//
// Pixels come from screenshots of the holder; a WebGPU canvas cannot be read
// back. The midpoint law is pinned by `refractionLaw.test.ts`.
//
// The teeth for (2): switch the figure inside the LEAVING document —
// square to grid, the largest change its height field can take. At the
// start of the crossing the sheet must change. At the end it must not,
// because by then nothing of the leaving page is being drawn.
//
// For (1), both the arriving clock text and its footer pixels must change
// while the crossing is parked near its end. Other moving pixels cannot
// establish that the clock reached the texture.
//
// The teeth for (3), from Pete's report on 2026-08-22: hide the arriving
// document and ask whether anything of the sheet is left over the holder, then
// ask the browser for a caret at thirty points across it. Both halves are
// needed. A canvas that still covers the sheet passes the caret test on its
// own, because the pointer relay lets a hit through to the DOM underneath —
// which is exactly the state the scene was in when the report came in.
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome } from '../findChrome.mjs'
import { readPageSlots } from '../gpuPage.mjs'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const labRoot = path.join(ROOT, 'apps', 'lab')
const CHROME = findChrome()

const strict = process.env.STRICT_CAPABILITY === '1'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function skip(reason) {
  const msg = `refraction-arriving gate SKIPPED: ${reason}`
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${msg}` : msg)
  process.exit(strict ? 1 : 0)
}

if (!CHROME) skip('no Chrome executable found (set CHROME_PATH)')

// Must match apps/lab/src/scenes/refraction/refractionTuning.ts.
const STAGE_W = 560
const STAGE_H = 420
// The largest channel gap from a rect's first pixel that still counts as a flat
// rect. The landed holder shows one flat ground; the lifted sheet shows two
// documents, whose ink is far from it. Set from the first run (see the report).
const FLAT = 8
// Below this the figure switch did not reach the sheet at all; the
// measured value with a live leaving page is ≈6.8 (2026-08-22).
const CHANGED = 2.0
// Above this the leaving page is still contributing at the end of the
// crossing. Not zero: both documents print a clock, and the arriving
// one's digits move between the two grabs.
const SETTLED = 0.5

/** Luminance gap that counts a cell as showing different content. */
const CONTENT = 20

/** Luminance gap under which a cell counts as matching a document exactly. */
const NEAR = 4

/**
 * How many of the changing cells must be whole at the midpoint.
 *
 * A global crossfade scores 0 here by construction — every pixel is a blend
 * of both, and a crossfade behind the same glass still scores 0, because a
 * reflection does not make a cell match a document.
 *
 * The glass is why this number is not 100%. Everything optical — the bend,
 * the dispersion, the room reflection, the rim — lives on the drop's
 * meniscus, which is a thin band, so most of what the drop covers is the
 * arriving page shown straight. Measured 2026-08-22 at the committed
 * tuning: 59%, and 59% again with the mirror dragged to 0 and to its
 * maximum, because a knob that only paints the meniscus cannot move a
 * whole-cell score. This floor is set well under that so retuning the drop
 * has room, and no blend can reach it.
 *
 * The same front scored 37% before the rewrite that day, when the glass was
 * a relief of the leaving page's ink and the reflection sat on every glyph
 * edge on the sheet.
 */
const PURE_FLOOR = 0.25

/**
 * The last scrub position that is still a lift, one step short of the end.
 *
 * The input's own `step` is 0.001, so this is as close to the landing as the
 * gate can park without taking it. Everything that reads the sheet's PIXELS
 * at the end of the crossing reads here; t = 1 has no sheet to read.
 */
const END = 0.999

let browser, server
const deadline = setTimeout(() => {
  console.error('refraction-arriving: hard 120s deadline hit')
  browser?.process()?.kill('SIGKILL')
  process.exit(1)
}, 120_000)

const problems = []
const check = (ok, message) => {
  if (!ok) problems.push(message)
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`)
}

try {
  browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--enable-features=CanvasDrawElement',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      ...(process.env.CI ? ['--no-sandbox'] : []),
    ],
  })

  const probe = await browser.newPage()
  const capable = await probe.evaluate(
    () => 'drawElementImage' in document.createElement('canvas').getContext('2d'),
  )
  await probe.close()
  if (!capable) {
    await browser.close()
    browser = null
    skip(`Chrome at ${CHROME} has no drawElementImage`)
  }

  server = await createServer({ root: labRoot, logLevel: 'warn', server: { port: 0 } })
  await server.listen()
  const port = server.config.server.port ?? server.httpServer.address().port

  const errors = []
  const page = await browser.newPage()
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) {
      errors.push(m.text())
    }
  })
  await page.setViewport({ width: 1280, height: 860, deviceScaleFactor: 1 })
  await page.goto(`http://localhost:${port}/?scene=refraction&bare`, { waitUntil: 'load' })
  await page.waitForFunction(
    () => (window.__munari?.gpuStats?.('refraction')?.renderCount ?? 0) > 0 && document.querySelector('.refraction-doc[data-doc="I"]'),
    { timeout: 30_000 },
  )
  await page.evaluate(() => document.fonts.ready)
  await sleep(1500)

  const setScrub = (v) => {
    const input = document.querySelector('.refraction-scrub')
    const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    set.call(input, String(v))
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const scrub = async (v, settle = 500) => {
    await page.evaluate(setScrub, v)
    await sleep(settle)
    const actual = await page.$eval('.refraction-scrub', input => Number(input.value))
    if (actual !== v) throw new Error(`scrub did not reach ${v}; it reports ${actual}`)
  }

  // Where the sheet is drawn and where the arriving page lands. A missing
  // holder throws, so a renamed marker fails here.
  const holderBox = () => {
    const holder = document.querySelector('.refraction-holder')
    if (!holder) throw new Error('the refraction scene has no .refraction-holder')
    const r = holder.getBoundingClientRect()
    return { x: r.left, y: r.top, width: r.width, height: r.height }
  }

  // Who presents the leaving document. Its page slot hides while the scene
  // draws it. A missing slot throws (gpuPage.mjs), so a renamed marker fails
  // the gate instead of reading as "on the page".
  const presentation = async () => {
    const slots = await page.evaluate(readPageSlots, '.refraction-holder', 1)
    if (slots === null) throw new Error('the refraction scene has no .refraction-holder')
    return slots[0].presenting ? 'scene' : 'page'
  }

  // A screenshot of the holder, reduced to what the clauses compare: the mean
  // luminance of a coarse and a fine grid, the pixels of the arriving
  // document's footer clock, and how far any pixel strays from the first one.
  const reduceInPage = async ({ b64, clockBox }) => {
    const img = new Image()
    img.src = `data:image/png;base64,${b64}`
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const context = canvas.getContext('2d')
    context.drawImage(img, 0, 0)
    const { data, width: w, height: h } = context.getImageData(0, 0, canvas.width, canvas.height)
    const N = 12
    const cell = new Array(N * N).fill(0)
    const count = new Array(N * N).fill(0)
    // A second, finer grid. The 12x12 signature above has pinned deltas on
    // it and must not move; the crossfade clause needs cells small enough
    // that a paragraph and its margin land in different ones.
    const F = 40
    const G = 30
    const fine = new Array(F * G).fill(0)
    const fineCount = new Array(F * G).fill(0)
    const clockPixels = []
    let strayed = 0
    for (let i = 0; i < w * h; i++) {
      const lum = data[i * 4] * 0.2126 + data[i * 4 + 1] * 0.7152 + data[i * 4 + 2] * 0.0722
      const col = i % w
      const row = Math.floor(i / w)
      for (let c = 0; c < 3; c++) strayed = Math.max(strayed, Math.abs(data[i * 4 + c] - data[c]))
      if (clockBox && col >= clockBox.left && col < clockBox.right && row >= clockBox.top && row < clockBox.bottom) {
        clockPixels.push(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])
      }
      const k = Math.floor((row / h) * N) * N + Math.floor((col / w) * N)
      cell[k] += lum
      count[k]++
      const fk = Math.floor((row / h) * G) * F + Math.floor((col / w) * F)
      fine[fk] += lum
      fineCount[fk]++
    }
    return {
      w,
      h,
      strayed,
      clockPixels,
      sig: cell.map((v, i) => v / (count[i] || 1)),
      fine: fine.map((v, i) => v / (fineCount[i] || 1)),
    }
  }

  // The arriving document's footer, in holder pixels. While the arriving
  // document is a capture its own box is parked at the canvas origin, so the
  // footer's offset within that box is where it lands on the sheet at the end
  // of the crossing, where the sheet shows it unscaled.
  const clockRegion = () => {
    const doc = document.querySelector('.refraction-doc[data-doc="II"]')
    const clock = doc?.querySelector('.refraction-tick')
    if (!doc || !clock) throw new Error('arriving clock is missing from the capture source')
    const docRect = doc.getBoundingClientRect()
    // Footer bounds stay fixed when the digits change width.
    const footRect = clock.closest('.refraction-foot').getBoundingClientRect()
    return {
      text: clock.textContent,
      box: {
        left: Math.max(0, Math.floor(footRect.left - docRect.left)),
        right: Math.min(docRect.width, Math.ceil(footRect.right - docRect.left)),
        top: Math.max(0, Math.floor(footRect.top - docRect.top)),
        bottom: Math.min(docRect.height, Math.ceil(footRect.bottom - docRect.top)),
      },
    }
  }

  const grab = async ({ clock = false } = {}) => {
    const region = clock ? await page.evaluate(clockRegion) : null
    if (region && (region.box.right <= region.box.left || region.box.bottom <= region.box.top)) {
      throw new Error('arriving clock has no measurable pixel region')
    }
    const png = await page.screenshot({ clip: await page.evaluate(holderBox) })
    const reduced = await page.evaluate(reduceInPage, { b64: Buffer.from(png).toString('base64'), clockBox: region?.box ?? null })
    return { ...reduced, clock: { text: region?.text ?? null, pixels: reduced.clockPixels } }
  }

  // What the browser will let a user do over the sheet. Points are sampled
  // across the holder rather than at its centre: a single probe lands in a
  // margin often enough to pass a broken landing.
  const carets = () => {
    const holder = document.querySelector('.refraction-holder')
    if (!holder) throw new Error('the refraction scene has no .refraction-holder')
    const r = holder.getBoundingClientRect()
    const docs = new Set()
    let points = 0
    let hits = 0
    for (let fy = 0.12; fy < 0.92; fy += 0.16) {
      for (let fx = 0.06; fx < 0.62; fx += 0.11) {
        points++
        const range = document.caretRangeFromPoint?.(
          Math.round(r.left + r.width * fx),
          Math.round(r.top + r.height * fy),
        )
        const node = range?.startContainer
        const el = node ? (node.nodeType === 1 ? node : node.parentElement) : null
        const doc = el?.closest('[data-doc]')
        if (!doc) continue
        hits++
        docs.add(doc.getAttribute('data-doc'))
      }
    }
    return { points, carets: hits, docs: [...docs].sort() }
  }

  const documents = () => [...document.querySelectorAll('.refraction-doc[data-doc]')].map((doc) => doc.getAttribute('data-doc'))

  // The figure buttons belong to the leaving document, wherever the runtime keeps its live node.
  const pressFormButton = (index) => page.evaluate((i) => {
    const buttons = document.querySelectorAll('.refraction-doc[data-doc="I"] .refraction-formbtn')
    if (buttons.length !== 3) throw new Error(`the leaving document has ${buttons.length} figure buttons, not 3`)
    buttons[i].click()
  }, index)

  const diff = (a, b) =>
    a.sig.reduce((s, v, i) => s + Math.abs(v - b.sig[i]), 0) / a.sig.length

  /**
   * Share of the cells that actually differ between the two documents which,
   * mid-crossing, still match one of them exactly.
   *
   * This is what separates a front from a crossfade, and nothing simpler
   * does. Contrast cannot: the revealed part of the sheet is genuinely
   * softer than either endpoint, because it is being refracted, so a
   * stddev reads a working bend and a broken blend the same way.
   */
  const pureShare = (leaving, arriving, mid) => {
    const changing = leaving.fine
      .map((_, i) => i)
      .filter((i) => Math.abs(leaving.fine[i] - arriving.fine[i]) > CONTENT)
    if (!changing.length) return { share: 0, cells: 0 }
    const pure = changing.filter(
      (i) => Math.abs(mid.fine[i] - leaving.fine[i]) < NEAR
        || Math.abs(mid.fine[i] - arriving.fine[i]) < NEAR,
    ).length
    return { share: pure / changing.length, cells: changing.length }
  }

  // ── both documents are live, and the scene presents the sheet ────────
  check((await presentation()) === 'page', 'the leaving document is on the page at rest')
  await scrub(0.5)
  const named = (await page.evaluate(documents)).sort()
  check(named.join() === 'I,II', `both documents are live while the crossing is open (${named.join(', ')})`)
  check((await presentation()) === 'scene', 'the scene presents the sheet once the crossing is open')

  const midPixels = await grab()
  // The sheet is read back at the holder's live box, so a stylesheet that
  // resized the stage would move the rect under every clause below and the
  // signatures would still compare cleanly against each other.
  check(
    midPixels.w === STAGE_W && midPixels.h === STAGE_H,
    `the sheet is the stage box (${midPixels.w}×${midPixels.h})`,
  )
  // The leaving page's slot is hidden here, so anything on the holder is the
  // shader's. A shader that failed to build draws nothing and leaves it flat.
  check(
    midPixels.strayed > FLAT,
    `the shader built and drew over its rect (largest gap from the first pixel ${midPixels.strayed} > ${FLAT})`,
  )

  // ── the arriving document is a live layout, not a picture ────────────
  // Parked one scrub step short of the end, not at it. At t = 1 the crossing
  // has LANDED: the sheet is gone and the arriving document is ordinary DOM,
  // so there is no texture left to sample. 0.999 is the last position where
  // the sheet is still drawn from a texture, and the picture there is the
  // landing's.
  await scrub(END)
  const first = await grab({ clock: true })
  await sleep(600)
  const second = await grab({ clock: true })
  const clockChanges = first.clock.pixels.filter((value, index) => value !== second.clock.pixels[index]).length
  check(
    first.clock.text !== second.clock.text &&
      first.clock.pixels.length === second.clock.pixels.length &&
      clockChanges > 0,
    `the arriving document keeps painting while it is only being sampled ` +
      `(clock ${first.clock.text} → ${second.clock.text}; ${clockChanges} changed footer color values)`,
  )

  // ── the crossing lands back in the compositor's hold ──────────────────
  // The defect this pins, from Pete's report on 2026-08-22: the scene lifted
  // at any t above zero and never landed on the far side, so a canvas layer sat
  // over the page forever and none of the arriving document's words could be
  // selected. They had never been anywhere but a texture.
  //
  // Both halves are checked because either alone passes while broken. A
  // canvas that still covers the sheet passes the caret test, since the
  // relay lets a hit through to the DOM underneath — that is exactly the
  // state this scene was in when the report came in.
  await scrub(1, 900)
  check((await presentation()) === 'scene', 'the leaving document stays off the page after the landing')
  await page.evaluate(() => {
    const host = document.querySelector('.refraction-arriving-host')
    if (!host) throw new Error('the landed crossing has no .refraction-arriving-host')
    host.style.visibility = 'hidden'
  })
  await sleep(300)
  const bare = await grab()
  await page.evaluate(() => { document.querySelector('.refraction-arriving-host').style.visibility = '' })
  check(
    bare.strayed <= FLAT,
    `the sheet goes back to the compositor at t=1 (` +
      `largest gap over the holder with the arriving page hidden: ${bare.strayed} ≤ ${FLAT})`,
  )
  const landing = await page.evaluate(carets)
  check(
    landing.carets === landing.points && landing.docs.join() === 'II',
    `and the arriving document is selectable DOM ` +
      `(${landing.carets}/${landing.points} points take a caret, in [${landing.docs}])`,
  )

  // ── nothing of the leaving document survives the landing ─────────────
  await scrub(0.02, 400)
  const beforeSwitch = await grab()
  await pressFormButton(2)
  await sleep(600)
  const afterSwitch = await grab()
  // ── the midpoint is a front, not a crossfade ─────────────────────────
  // A global mix(outgoing, incoming, t) puts every pixel at half strength
  // halfway through: measured 2026-08-22, every changing cell was a blend of
  // both documents and none matched either, which is why the middle read as
  // ghosted. The aperture threshold leaves most of them whole. This clause
  // is what stops a future tuning pass from quietly reintroducing the
  // crossfade — nothing else here would notice.
  const pure = pureShare(beforeSwitch, first, midPixels)
  check(
    pure.share > PURE_FLOOR,
    `the midpoint is a front, not a blend ` +
      `(${(pure.share * 100).toFixed(0)}% of ${pure.cells} changing cells match one ` +
      `document exactly, floor ${PURE_FLOOR * 100}%)`,
  )

  const startDelta = diff(beforeSwitch, afterSwitch)
  check(
    startDelta > CHANGED,
    `switching the leaving figure changes the sheet at the start (${startDelta.toFixed(2)} > ${CHANGED})`,
  )

  await scrub(END)
  const landedGrid = await grab()
  await pressFormButton(0)
  await sleep(600)
  const landedSquare = await grab()
  const endDelta = diff(landedGrid, landedSquare)
  check(
    endDelta < SETTLED,
    `and does not change the sheet at the end of the crossing ` +
      `(${endDelta.toFixed(2)} < ${SETTLED})`,
  )

  check(errors.length === 0, `no page errors (${errors.length})`)
  if (errors.length) console.error(errors.join('\n'))
} catch (error) {
  problems.push(String(error?.stack ?? error))
  console.error(error)
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}

if (problems.length) {
  console.error(`\nrefraction-arriving gate FAILED (${problems.length})`)
  process.exit(1)
}
console.log('\nrefraction-arriving gate passed')
