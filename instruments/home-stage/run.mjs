// gate:home-stage — every demo the home page advertises, framed on a phone.
//
// The home stage scales a desktop-composed demo down from a 720 px frame and
// frames a demo with its own phone layout at the stage's width
// (homeStageLaw.ts). Scaled from 720 px, Flight drew its two desktop columns
// at half size on a 390 px phone, and its stacked layout never applied
// (2026-12-16). At 390 and 360 px this gate chooses each demo in
// sceneCatalog.ts and requires: a catalog flag that marks exactly the demos
// this gate knows have a phone layout, the frame width that calls for, a
// frame drawn edge to edge on the stage, a demo with a phone layout whose
// visible elements all end inside its frame, a demo that reports ready, a
// frame that is inert while it is still transparent and not once it shows, and
// no page errors, each reported under the demo or load that raised it. The
// home page clips sideways overflow (home.css), so the gate does not measure
// it. Flight scrolls inside a fixed board, so its document never
// widens when a column overflows; the gate reads element edges for that
// reason.
//
// Each fault must fail at both widths and nothing else.
// HOME_STAGE_FAULT=phone-layout-scaled serves a stage that scales every demo
// from 720 px, so Flight's frame is the wrong width.
// HOME_STAGE_FAULT=phone-columns-off serves Flight without its stacked
// columns, so Today runs off the right edge of a frame of the right width.
// HOME_STAGE_FAULT=stage-unscaled serves a stage that never scales its frame,
// so a desktop-composed demo draws wider than the stage.
// HOME_STAGE_FAULT=stage-origin-centered scales the frame about its center,
// so it draws off the stage's left edge.
// HOME_STAGE_FAULT=flight-phone-flag-off drops Flight's catalog flag.
// HOME_STAGE_FAULT=hidden-frame-focusable drops the frame's inert, so a
// loading demo's controls take Tab while the frame is transparent.
// HOME_STAGE_SHOTS=<folder> saves one screenshot per demo and width.
//
// Ownership: homeStageLaw.ts sizes the frame; sourcePatches.mjs holds the faults.
//
// Limits: it measures layout, so a demo that fits but draws badly still passes.

import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'
import { armHardDeadline } from '../hardDeadline.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const labRoot = path.resolve(here, '..', '..', 'apps', 'lab')
// Flight's own CSS lays it out for a phone. The gate names it rather than
// trusting the catalog flag it checks.
const PHONE_LAYOUT_IDS = new Set(['flight'])
const fault = process.env.HOME_STAGE_FAULT || null
if (fault && !faults[fault]) throw new Error(`HOME_STAGE_FAULT=${fault} names no fault; known: ${Object.keys(faults).join(', ')}`)
const shots = process.env.HOME_STAGE_SHOTS ? path.resolve(process.env.HOME_STAGE_SHOTS) : null
if (shots) mkdirSync(shots, { recursive: true })
const chromePath = findChrome()
if (!chromePath) {
  console.warn('home-stage gate SKIPPED: no Chrome executable found (set CHROME_PATH)')
  process.exit(process.env.STRICT_CAPABILITY === '1' ? 1 : 0)
}

// An iPhone 14 and a 360 px Android phone, the two widths the stage must fit.
const PHONES = [
  { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
  { width: 360, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
]
// The width a phone-sized stage scales a desktop-composed demo from (homeStageLaw.ts).
const PHONE_FRAME_WIDTH = 720
const DEMO_READY_MS = 30_000

let browser
let server
const deadline = armHardDeadline(import.meta.url, () => browser?.process()?.kill('SIGKILL'))

const problems = []

try {
  browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [...WEBGPU_CHROME_ARGS, '--enable-unsafe-swiftshader', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
  })
  server = await createServer({
    root: labRoot,
    logLevel: 'silent',
    server: { port: 0 },
    plugins: [sourcePatchPlugin('home-stage', sourcePatches, () => ({ fault }))],
  })
  await server.listen()
  const { DEMOS } = await server.ssrLoadModule('/src/components/sceneCatalog.ts')
  const origin = `http://localhost:${server.httpServer.address().port}`

  for (const phone of PHONES) {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) errors.push(message.text())
    })
    await page.setViewport(phone)
    await page.goto(`${origin}/?scene=home`, { waitUntil: 'load' })
    await page.waitForSelector('.home-index button')
    for (const error of errors.splice(0)) problems.push(`home at ${phone.width} px: ${error}`)
    for (const demo of DEMOS) {
      const where = `${demo.id} at ${phone.width} px`
      // React commits the click's update in a microtask, so the read waits
      // one; a frame cannot report ready before its document loads.
      const chosen = await page.evaluate(async (title, id) => {
        ;[...document.querySelectorAll('.home-index button')].find((button) => button.querySelector('b')?.textContent === title)?.click()
        await Promise.resolve()
        const frame = document.querySelector(`iframe.home-stage-frame[src*="scene=${id}&"]`)
        return frame && { loaded: frame.hasAttribute('data-loaded'), inert: frame.inert }
      }, demo.title, demo.id)
      if (!chosen) problems.push(`${where}: no frame showed the chosen demo in the task that chose it, so its hidden state was not read`)
      else if (!chosen.loaded && !chosen.inert) problems.push(`${where}: the frame takes focus while it is hidden`)
      const ready = await page
        .waitForSelector(`iframe.home-stage-frame[src*="scene=${demo.id}&"][data-loaded]`, { timeout: DEMO_READY_MS })
        .then(() => true, () => false)
      if (!ready) {
        problems.push(`${where}: the demo never reported ready`)
        for (const error of errors.splice(0)) problems.push(`${where}: ${error}`)
        continue
      }
      if (await page.$eval('iframe.home-stage-frame', (frame) => frame.inert)) problems.push(`${where}: the frame stays inert once it shows`)
      await page.evaluate(() => document.querySelector('.home-stage')?.scrollIntoView({ block: 'start', behavior: 'instant' }))
      const measured = await page.evaluate(() => {
        const panel = document.querySelector('.home-stage-panel')
        const frame = document.querySelector('iframe.home-stage-frame')
        const view = frame?.contentWindow
        const body = frame?.contentDocument?.body
        if (!panel || !view || !body) return null
        const drawn = [...body.querySelectorAll('*')].filter((element) => {
          const box = element.getBoundingClientRect()
          return box.width > 0 && box.height > 0 && view.getComputedStyle(element).visibility !== 'hidden' && !element.closest('.sr-only')
        })
        const rightmost = drawn.reduce((best, element) => (!best || element.getBoundingClientRect().right > best.getBoundingClientRect().right ? element : best), null)
        const widest = rightmost && {
          right: Math.round(rightmost.getBoundingClientRect().right),
          name: [rightmost.tagName.toLowerCase(), ...[...rightmost.classList].slice(0, 1)].join('.'),
        }
        const panelBox = panel.getBoundingClientRect()
        const frameBox = frame.getBoundingClientRect()
        return {
          panelWidth: panel.clientWidth,
          frameWidth: frame.offsetWidth,
          leftGap: Math.round(frameBox.left - panelBox.left),
          rightGap: Math.round(panelBox.right - frameBox.right),
          drawnWidth: frameBox.width,
          innerWidth: view.innerWidth,
          widest,
        }
      })
      if (!measured) {
        problems.push(`${where}: the stage has no loaded frame to measure`)
        for (const error of errors.splice(0)) problems.push(`${where}: ${error}`)
        continue
      }
      const expectedWidth = PHONE_LAYOUT_IDS.has(demo.id) ? measured.panelWidth : PHONE_FRAME_WIDTH
      if (Boolean(demo.phoneLayout) !== PHONE_LAYOUT_IDS.has(demo.id)) {
        problems.push(`${where}: the catalog ${demo.phoneLayout ? 'marks' : 'does not mark'} it as laid out for a phone`)
      } else if (measured.frameWidth !== expectedWidth) {
        problems.push(`${where}: the frame is ${measured.frameWidth} px wide, not ${expectedWidth}${demo.phoneLayout ? ', the stage width its phone layout needs' : ''}`)
      }
      if (Math.abs(measured.drawnWidth - measured.panelWidth) > 1) {
        problems.push(`${where}: the frame draws ${Math.round(measured.drawnWidth)} px wide on a ${measured.panelWidth} px stage`)
      } else if (Math.abs(measured.leftGap) > 1 || Math.abs(measured.rightGap) > 1) {
        problems.push(`${where}: the frame draws ${measured.leftGap} px in from the stage's left and ${measured.rightGap} px from its right`)
      }
      if (demo.phoneLayout && !measured.widest) problems.push(`${where}: the demo drew no elements, so its phone layout was not checked`)
      else if (demo.phoneLayout && measured.widest.right > measured.innerWidth + 1) {
        problems.push(`${where}: ${measured.widest.name} ends at ${measured.widest.right} px in a ${measured.innerWidth} px frame, so the phone layout does not fit`)
      }
      for (const error of errors.splice(0)) problems.push(`${where}: ${error}`)
      if (shots) {
        // The stage fades a frame in over 200 ms once it reports ready (home.css).
        await new Promise((resolve) => setTimeout(resolve, 300))
        await page.screenshot({ path: path.join(shots, `${demo.id}-${phone.width}.png`) })
      }
    }
    await page.close()
  }
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}

if (fault) {
  const caught = problems.filter((problem) => faults[fault].fails.test(problem))
  const unexpected = problems.filter((problem) => !caught.includes(problem))
  const missed = PHONES.filter((phone) => !caught.some((problem) => problem.includes(` at ${phone.width} px: `))).map((phone) => phone.width)
  if (missed.length || unexpected.length) {
    console.error(`home-stage gate FAILED: the ${fault} fault must fail with its declared failure at every width and nothing else; caught: ${caught.length}; missed at: ${missed.join(', ') || 'none'} px; other problems: ${unexpected.join(' | ') || 'none'}`)
    process.exit(1)
  }
  console.log(`home-stage gate PASSED — the ${fault} fault failed its check (${caught.length})`)
  process.exit(0)
}
if (problems.length) {
  console.error(`home-stage gate FAILED (${problems.length}):`)
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}
console.log('home-stage gate PASSED — every demo framed at 390 and 360 px')
