// Paired capture handoff — actual page pixels with the outgoing draw paused.
// Repeat with the DOM update triggered at texture copy to expose an early commit.
//
// Every screenshot follows a complete draw of the overlay canvas (completeDraw.ts,
// decisions.md #81): the postcard stamp mounts hidden and joins the draw once its
// pipelines are built, so a screenshot two frames after a settle can show a cover
// that lacks it. The helper must be served from this checkout, as '/@fs' + path.
//
// The probe's Vite server applies the source patches; the browser fetches with no
// request interception. Puppeteer's interception left the lamp's relief worker
// waiting on its own module imports in 7 of 36 page loads on GitHub's ubuntu-latest
// (2026-12-05, Puppeteer 25.4), and 0 of 12 loads without it. That worker's mask
// is part of the lamp's readiness, so a stalled import held page-ready past the
// 60 s wait, or until the lamp's fallback showed the page without its live form.
//
// Postcard runs again under prefers-reduced-motion: its transition is created to
// play (decisions.md #77), so the same captures and draw order must hold.
//
// native or snapdom as an argument runs one engine. STALE_GPU=1 blocks each
// texture upload in turn and checks that the handoff waits.
//
// Limits: the clock is frozen, so a pass says nothing about latency. Only Postcard
// is checked.
import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { HTML_IN_CANVAS_ENGINE, SNAPDOM_ENGINE } from '../captureEngineNames.ts'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { LAMP_DEADLINE_MS } from '../lampDeadline.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { sourcePatches, WAIT_MS } from './sourcePatches.mjs'

const scenes = {
  postcard: {
    target: '[data-api-live] .postcard-card',
    trigger: '[data-api-live] .postcard-msg button',
    canvas: 'canvas[data-api-capture-consumer]',
    changed: () => !!document.querySelector('[data-api-live] .postcard-postmark'),
    done: 1000,
  },
}

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const completeDrawUrl = '/@fs' + path.join(ROOT, 'instruments', 'completeDraw.ts')

// Wraps the overlay renderer once per page, so each outermost draw to the canvas
// records whether it held an object back.
const installDrawLog = page => page.evaluate(async url => {
  const { isCompleteDraw } = await import(url)
  const handoff = window.handoff
  const { gl } = handoff
  const render = gl.render
  let depth = 0
  handoff.canvasDraws = 0
  handoff.lastDrawComplete = false
  gl.render = function (...args) {
    depth++
    try {
      return render.apply(this, args)
    } finally {
      depth--
      if (depth === 0 && this.getRenderTarget() === null) {
        handoff.canvasDraws++
        handoff.lastDrawComplete = isCompleteDraw(this)
      }
    }
  }
}, completeDrawUrl)

// Two frames, then a draw that held nothing back. A demand canvas draws only when asked.
const settle = async page => {
  await page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  ))
  await page.evaluate(async waitMs => {
    const handoff = window.handoff
    const seen = handoff.canvasDraws
    const deadline = Date.now() + waitMs
    while (!(handoff.canvasDraws > seen && handoff.lastDrawComplete)) {
      if (Date.now() > deadline) throw new Error(`The overlay canvas did not complete a draw within ${waitMs} ms`)
      handoff.invalidate()
      await new Promise(requestAnimationFrame)
    }
  }, WAIT_MS)
}

// A channel step of one is rounding between two raster paths, not a change a
// person can see. Under Linux's software rasterizer the slot's text layer and
// the ride's canvas copy round 2 pixels of the scaled postcard one step apart;
// an early commit changes 754 pixels by up to 155 (decisions.md #89).
const ROUNDING_STEP = 1

// Mean squared channel difference, counting only differences above one rounding step.
function distance(page, actual, expected, region) {
  return page.evaluate(async (left, right, region, roundingStep) => {
    async function pixels(encoded) {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${encoded}`)).blob())
      const canvas = new OffscreenCanvas(image.width, image.height)
      const context = canvas.getContext('2d')
      context.drawImage(image, 0, 0)
      return context.getImageData(region.x, region.y, region.width, region.height).data
    }
    const [a, b] = await Promise.all([pixels(left), pixels(right)])
    let sum = 0
    for (let i = 0; i < a.length; i++) {
      const delta = Math.abs(a[i] - b[i])
      if (delta > roundingStep) sum += delta ** 2
    }
    return sum / a.length
  }, Buffer.from(actual).toString('base64'), Buffer.from(expected).toString('base64'), region, ROUNDING_STEP)
}

const staleGpu = process.env.STALE_GPU === '1'

const server = await createServer({
  root: path.join(ROOT, 'apps', 'lab'),
  logLevel: 'warn',
  server: { port: 0 },
  plugins: [sourcePatchPlugin('paired-capture', sourcePatches, () => ({ staleGpu }))],
})
await server.listen()
const labUrl = server.resolvedUrls?.local[0]
assert(labUrl, 'Vite did not start')

async function handoff(browser, scene, engine, fault, reducedMotion = false) {
  const target = scenes[scene]
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('404 (Not Found)')) errors.push(message.text())
  })
  try {
    // At this width the postcard is scaled below its native layout size.
    await page.setViewport({ width: 390, height: 850, deviceScaleFactor: 1 })
    if (reducedMotion) await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
    page.setDefaultTimeout(WAIT_MS)
    await page.evaluateOnNewDocument((stale, fault) => {
      window.handoff = { draw: stale, fault, copies: [], draws: 0, blocked: null, uploads: 0 }
      if (!stale) return
      const blocked = new WeakMap()
      const renderers = new WeakSet()
      window.holdUpload = (renderer, texture) => {
        const { requested } = window.handoff
        if (!renderers.has(renderer)) {
          renderers.add(renderer)
          const upload = renderer.backend.updateTexture.bind(renderer.backend)
          renderer.backend.updateTexture = (candidate, options) => {
            const phase = blocked.get(candidate)
            if (phase && phase === window.handoff.blocked) {
              window.handoff.uploads++
              window.handoff.lastBlocked = phase
              return
            }
            return upload(candidate, options)
          }
        }
        if (blocked.has(texture)) return
        blocked.set(texture, requested)
        let callback = texture.onUpdate
        Object.defineProperty(texture, 'onUpdate', {
          get: () => requested === window.handoff.blocked ? null : callback,
          set: next => { callback = next },
        })
      }
      window.handoff.blocked = 'capture-before'
    }, staleGpu, fault)
    const url = new URL(labUrl)
    url.search = new URLSearchParams({ scene, framed: '', lampDeadlineMs: String(LAMP_DEADLINE_MS) })
    if (engine === 'snapdom') url.searchParams.set('capture', 'snapdom')
    await page.goto(url.href, { waitUntil: 'networkidle0' })
    await page.waitForSelector(target.canvas)
    // A blinking caret differs between the covered and the live screenshot of a focused input.
    await page.addStyleTag({ content: '* { caret-color: transparent !important }' })
    await installDrawLog(page)
    assert.equal(await page.evaluate(() => window.__munari.engine()), engine === 'native' ? HTML_IN_CANVAS_ENGINE : SNAPDOM_ENGINE)
    if (scene === 'postcard') {
      await page.waitForSelector('.light-page[data-page-ready]')
      assert(await page.$('[data-api-live] .postcard-addr input'), 'The postcard page opened without its live form: the lamp fell back to page content')
      await page.$eval('.light-host', host => { host.style.visibility = 'hidden' })
      await page.type('[data-api-live] .postcard-addr input', 'Ada')
    }
    await page.$eval(target.trigger, button => button.scrollIntoView({ block: 'center' }))
    await page.hover(target.trigger)
    // Match the initial focus styling across the reference and both draw paths.
    await page.$eval(target.trigger, button => button.focus())
    await settle(page)
    const region = await page.$eval(target.target, element => {
      const rect = element.getBoundingClientRect()
      return {
        x: Math.ceil(rect.x + rect.width * 0.04),
        y: Math.ceil(rect.y + rect.height * 0.05),
        width: Math.floor(rect.width * 0.92),
        height: Math.floor(rect.height * 0.9),
      }
    })
    assert(region.x >= 0 && region.y >= 0 && region.y + region.height <= 850, `${scene}: sample must be visible`)
    if (scene === 'postcard') {
      assert(await page.$eval(target.target, card => card.getBoundingClientRect().width < card.offsetWidth),
        'The probe must exercise a scaled postcard')
    }
    await page.evaluate(() => {
      window.handoff.time = performance.now()
      Object.defineProperty(performance, 'now', { value: () => window.handoff.time })
    })
    const before = await page.screenshot()
    await page.click(target.trigger)
    if (staleGpu) {
      await page.waitForFunction(() => window.handoff.uploads > 0)
      await settle(page)
      const held = await page.screenshot()
      const early = await page.evaluate(target.changed)
      const copies = await page.evaluate(() => window.handoff.copies)
      const verifyUpload = () => {
        assert(!early && copies.length === 0, 'Outgoing upload must precede the copy and DOM update')
      }
      if (fault === 'capture-before') {
        assert.throws(verifyUpload, /Outgoing upload/)
        assert.deepEqual(errors, [])
        return 'caught an early copy or update with the upload blocked'
      }
      verifyUpload()
      assert.equal(await distance(page, held, before, region), 0)
      await page.evaluate(() => { window.handoff.blocked = 'capture-after' })
      await page.waitForFunction(target.changed)
      await page.waitForFunction(() => window.handoff.lastBlocked === 'capture-after')
      await settle(page)
      const outgoing = await page.screenshot()
      await page.evaluate(() => { window.handoff.time += 500 })
      await settle(page)
      const mismatch = await distance(page, outgoing, await page.screenshot(), region)
      const copyOrder = await page.evaluate(() => window.handoff.copies)
      const verifyIncoming = () => {
        assert(mismatch === 0 && copyOrder.length === 1 && copyOrder[0] === 'before',
          'The outgoing pixels must stay held while the incoming upload is blocked')
      }
      if (fault === 'capture-after') {
        assert.deepEqual(copyOrder, ['before', 'after'])
        assert(mismatch > 0, 'Bypassing the incoming upload check must change painted pixels before release')
        assert.throws(verifyIncoming, /incoming upload is blocked/)
        assert.deepEqual(errors, [])
        return 'caught an early reveal with the incoming upload blocked'
      }
      verifyIncoming()
      await page.evaluate(() => { window.handoff.blocked = null })
    }
    await page.waitForFunction(() => window.handoff.copies.includes('before'))
    await settle(page)
    if (!staleGpu) {
      const blocked = await page.screenshot()
      const committedBehindBlockedDraw = await page.evaluate(target.changed)
      const blockedMismatch = await distance(page, blocked, before, region)
      const verifyBlocked = () => assert(!committedBehindBlockedDraw && blockedMismatch === 0,
        `${scene}: early commit before the outgoing draw (DOM changed: ${committedBehindBlockedDraw}, pixel error: ${blockedMismatch})`)
      if (fault) {
        assert(committedBehindBlockedDraw && blockedMismatch > 0)
        assert.equal(await page.evaluate(() => window.handoff.draws), 0)
        assert.throws(verifyBlocked, /early commit before the outgoing draw/)
        assert.deepEqual(errors, [])
        return 'caught early commit in the DOM and in painted pixels'
      }
      verifyBlocked()
      await page.evaluate(() => { window.handoff.draw = true })
    }
    await page.waitForFunction(target.changed)
    await page.waitForFunction(() => window.handoff.copies.includes('after'))
    assert.deepEqual(await page.evaluate(() => window.handoff.copies), ['before', 'after'])
    assert(await page.evaluate(() => window.handoff.draws > 0))
    await settle(page)
    const held = await page.screenshot()
    let capturedIncoming
    if (scene === 'postcard') {
      await page.evaluate(() => { window.handoff.time += 310 })
      await page.$eval(target.target, card => { card.style.visibility = 'hidden' })
      await settle(page)
      capturedIncoming = await page.screenshot()
      await page.$eval(target.target, card => { card.style.visibility = '' })
    }
    await page.evaluate(done => { window.handoff.time += done }, target.done)
    await settle(page)
    const after = await page.screenshot()
    const change = await distance(page, before, after, region)
    const heldBefore = await distance(page, held, before, region)
    const heldAfter = await distance(page, held, after, region)
    assert(change > 0 && heldBefore < heldAfter,
      `${scene}: outgoing pixels must cover the committed DOM (change ${change}, held vs before ${heldBefore}, held vs after ${heldAfter})`)
    if (capturedIncoming) {
      const stampRegion = await page.$eval('[data-api-live] .postcard-postmark', mark => {
        const rect = mark.getBoundingClientRect()
        return { x: Math.ceil(rect.left), y: Math.ceil(rect.top), width: Math.floor(rect.width), height: Math.floor(rect.height) }
      })
      const incomingAfter = await distance(page, capturedIncoming, after, stampRegion)
      const incomingBefore = await distance(page, capturedIncoming, before, stampRegion)
      assert(incomingAfter < incomingBefore,
        `Postcard must reveal the incoming stamp with the live card hidden (${incomingAfter} vs ${incomingBefore})`)
    }
    await page.$eval(target.canvas, canvas => { canvas.style.visibility = 'hidden' })
    await settle(page)
    assert.equal(await distance(page, after, await page.screenshot(), region), 0,
      `${scene}: end of the effect must match the live page`)
    await page.$eval(target.canvas, canvas => { canvas.style.visibility = '' })
    if (scene === 'postcard') {
      await page.evaluate(() => {
        const input = document.querySelector('[data-api-live] .postcard-addr input')
        input.focus()
        input.setSelectionRange(input.value.length, input.value.length)
        document.querySelector('[data-api-live] .postcard-msg button').click()
      })
      await page.waitForFunction(() => document.querySelectorAll('[data-api-live] .postcard-postmark').length === 2)
      assert(await page.$eval('[data-api-live] .postcard-addr input', input => input === document.activeElement))
      await page.keyboard.type(' Lovelace')
      await page.waitForFunction(() => document.querySelector('[data-api-live] .postcard-line').textContent === 'For Ada Lovelace, with love.')
      await settle(page)
      const typed = await page.screenshot()
      await page.$eval(target.canvas, canvas => { canvas.style.visibility = 'hidden' })
      await settle(page)
      assert.equal(await distance(page, typed, await page.screenshot(), region), 0, 'Typing must release the captured form')
    }
    assert.deepEqual(errors, [])
    return 'both captures, held and settled pixels, no early commit'
  } catch (error) {
    console.error(scene, engine, fault, reducedMotion, errors, await page.evaluate(() => ({
      status: (({ draw, fault, copies, draws, blocked, uploads, requested, failure, last, lastBlocked, canvasDraws, lastDrawComplete }) =>
        ({ draw, fault, copies, draws, blocked, uploads, requested, failure, last, lastBlocked, canvasDraws, lastDrawComplete }))(window.handoff),
      pageReady: document.querySelector('.light-page')?.dataset.pageReady ?? null,
      parked: document.querySelectorAll('[data-munari-parked]').length,
      postcardMarks: Array.from(document.querySelectorAll('.postcard-hero-holder'), holder => holder.querySelectorAll('.postcard-postmark').length),
      postcardName: document.querySelector('[data-api-live] .postcard-addr input')?.value,
    })))
    throw error
  } finally {
    await page.close()
  }
}

const engines = process.argv.slice(2)
for (const engine of engines.length ? engines : ['native', 'snapdom']) {
  assert(['native', 'snapdom'].includes(engine))
  const browser = await launchChrome({
    executablePath: requireChrome(),
    headless: true,
    args: [...WEBGPU_CHROME_ARGS, ...(engine === 'native' ? ['--enable-features=CanvasDrawElement'] : [])],
  })
  try {
    for (const scene of Object.keys(scenes)) {
      const result = await handoff(browser, scene, engine, false)
      console.log(`${engine} ${scene}: ${result}`)
      const faults = staleGpu ? ['capture-before', 'capture-after'] : [true]
      for (const fault of faults) {
        const caught = await handoff(browser, scene, engine, fault)
        console.log(`${engine} ${scene}: ${caught}`)
      }
      if (scene === 'postcard') console.log(`${engine} ${scene} reduced motion: ${await handoff(browser, scene, engine, false, true)}`)
    }
  } finally {
    await browser.close()
  }
}
await server.close()
