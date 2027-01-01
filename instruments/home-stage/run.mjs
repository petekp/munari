// gate:home-stage — every demo the home page advertises, framed on a phone.
//
// On a phone the home stage shows each demo at its real size, three quarters of
// the window tall (homeStageLaw.ts). Scaled from 720 px, as every demo but Flight
// was, a 44 px button gave a finger 24 px on a 390 px phone (2026-12-27). Knobs
// and Chrome hand kept every swipe that started on them, so the page behind them
// did not move. On two phones this gate chooses each demo in sceneCatalog.ts
// but the desktopOnly ones, and requires: a frame of the stage's width and the
// height picked for that phone, drawn edge to edge, visible elements that end
// inside the frame, a page that a swipe up on the demo scrolls, a demo that
// reports ready, a frame that is inert while it is still transparent and not
// once it shows, and no page errors, each reported under the demo or load that
// raised it. In a tablet's window it requires that a demo laid out for a desktop
// is scaled to the stage. A phone does not list Chrome hand, so its swipe is
// checked in the tablet's window.
// The home page clips sideways overflow (home.css), so the gate does not measure
// it. Flight scrolls inside a fixed board, so its document never widens when a
// column overflows; the gate reads element edges for that reason. It leaves out
// what a canvas holds, which shows only where the canvas draws it, and a shape that
// its SVG clips. The SVG's own box is read, and so is a shape in an SVG that lets
// its shapes past that box.
//
// Each fault must fail in every window it names, and nothing else.
// HOME_STAGE_FAULT=phone-layout-scaled gives a phone the tablet's scaled stage.
// HOME_STAGE_FAULT=phone-columns-off serves Flight without its stacked
// columns, so Today runs off the right edge of a frame of the right width.
// HOME_STAGE_FAULT=plants-unclipped lets Liquid calendar's plants out of their
// SVG, so leaves end past the right edge of the frame.
// HOME_STAGE_FAULT=page-held gives Knobs' scroller its containment back.
// HOME_STAGE_FAULT=hand-keeps-swipes drops Chrome hand's rule for a page that scrolls.
// HOME_STAGE_FAULT=stage-unscaled serves a stage that never scales its frame.
// HOME_STAGE_FAULT=stage-origin-centered scales the frame about its center,
// so it draws off the stage's left edge.
// HOME_STAGE_FAULT=hidden-frame-focusable drops the frame's inert, so a
// loading demo's controls take Tab while the frame is transparent.
// HOME_STAGE_SHOTS=<folder> saves one screenshot per demo and width.
//
// Ownership: homeStageLaw.ts sizes the frame; sourcePatches.mjs holds the faults.
//
// Limits: it measures layout and scrolling, so a demo that fits but draws badly
// still passes.

import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from '../checkServer.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'
import { armHardDeadline } from '../hardDeadline.mjs'
import { collectPageErrors } from '../pageErrors.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const labRoot = path.resolve(here, '..', '..', 'apps', 'lab')
// Flight scrolls its own board first, so a swipe on it does not reach the
// page. The stage leaves the page a strip.
const KEEPS_SWIPES = new Set(['flight'])
const fault = process.env.HOME_STAGE_FAULT || null
if (fault && !faults[fault]) throw new Error(`HOME_STAGE_FAULT=${fault} names no fault; known: ${Object.keys(faults).join(', ')}`)
const shots = process.env.HOME_STAGE_SHOTS ? path.resolve(process.env.HOME_STAGE_SHOTS) : null
if (shots) mkdirSync(shots, { recursive: true })
const chromePath = findChrome()
if (!chromePath) {
  console.warn('home-stage gate SKIPPED: no Chrome executable found (set CHROME_PATH)')
  process.exit(process.env.STRICT_CAPABILITY === '1' ? 1 : 0)
}

// Safari's page on an iPhone 14 and on a short 360 px phone, with the stage
// height each one gets: three quarters of the window, and at least 460 px.
const PHONES = [
  { width: 390, height: 664, deviceScaleFactor: 1, isMobile: true, hasTouch: true, stageHeight: 498 },
  { width: 360, height: 548, deviceScaleFactor: 1, isMobile: true, hasTouch: true, stageHeight: 460 },
]
const TABLET = { width: 820, height: 1180, deviceScaleFactor: 1, isMobile: true, hasTouch: true }
const DEMO_READY_MS = 30_000

// Three 120 px swipes up near the foot of the demo. The first may go to a demo
// that scrolls a little itself. The page has moved once it is 60 px on.
async function pageFollowsSwipes(page, width, stageHeight) {
  const before = await page.$eval('.home-page', (element) => element.scrollTop)
  const from = { x: width / 2, y: stageHeight * 0.9 }
  for (let swipe = 0; swipe < 3; swipe++) {
    await page.touchscreen.touchStart(from.x, from.y)
    for (let step = 1; step <= 10; step++) await page.touchscreen.touchMove(from.x, from.y - 12 * step)
    await page.touchscreen.touchEnd()
  }
  return page
    .waitForFunction((past) => document.querySelector('.home-page').scrollTop > past, { timeout: 10_000 }, before + 60)
    .then(() => true, () => false)
}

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

  for (const phone of [...PHONES, TABLET]) {
    const isTablet = phone === TABLET
    const page = await browser.newPage()
    const errors = collectPageErrors(page)
    await page.setViewport(phone)
    await page.goto(`${origin}/?scene=home`, { waitUntil: 'load' })
    await page.waitForSelector('.home-index button')
    for (const error of errors.splice(0)) problems.push(`home at ${phone.width} px: ${error}`)
    // One demo shows how a tablet's stage scales them all. The desktopOnly ones
    // come after it for their swipes.
    const desktopOnly = DEMOS.filter((demo) => demo.desktopOnly)
    for (const demo of isTablet ? [DEMOS[0], ...desktopOnly] : DEMOS.filter((demo) => !demo.desktopOnly)) {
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
        const isClippedBySvg = (element) => element.ownerSVGElement && view.getComputedStyle(element.ownerSVGElement).overflowX !== 'visible'
        const drawn = [...body.querySelectorAll('*')].filter((element) => {
          const box = element.getBoundingClientRect()
          return box.width > 0 && box.height > 0 && view.getComputedStyle(element).visibility !== 'hidden' && !element.closest('.sr-only, canvas *') && !isClippedBySvg(element)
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
          frameHeight: frame.offsetHeight,
          leftGap: Math.round(frameBox.left - panelBox.left),
          rightGap: Math.round(panelBox.right - frameBox.right),
          drawnWidth: frameBox.width,
          drawnHeight: frameBox.height,
          innerWidth: view.innerWidth,
          widest,
        }
      })
      if (!measured) {
        problems.push(`${where}: the stage has no loaded frame to measure`)
        for (const error of errors.splice(0)) problems.push(`${where}: ${error}`)
        continue
      }
      const picked = isTablet
        ? measured.frameWidth > measured.panelWidth
        : measured.frameWidth === measured.panelWidth && measured.frameHeight === phone.stageHeight
      if (!picked) {
        problems.push(`${where}: the frame is ${measured.frameWidth}×${measured.frameHeight} px, not ${isTablet ? `wider than the ${measured.panelWidth} px stage` : `the ${measured.panelWidth}×${phone.stageHeight} px of a phone`}`)
      }
      if (Math.abs(measured.drawnWidth - measured.panelWidth) > 1) {
        problems.push(`${where}: the frame draws ${Math.round(measured.drawnWidth)} px wide on a ${measured.panelWidth} px stage`)
      } else if (Math.abs(measured.leftGap) > 1 || Math.abs(measured.rightGap) > 1) {
        problems.push(`${where}: the frame draws ${measured.leftGap} px in from the stage's left and ${measured.rightGap} px from its right`)
      }
      if (!measured.widest) problems.push(`${where}: the demo drew no elements, so its layout was not checked`)
      else if (measured.widest.right > measured.innerWidth + 1) {
        problems.push(`${where}: ${measured.widest.name} ends at ${measured.widest.right} px in a ${measured.innerWidth} px frame, so its layout does not fit`)
      }
      for (const error of errors.splice(0)) problems.push(`${where}: ${error}`)
      if (shots) {
        // The stage fades a frame in over 200 ms once it reports ready (home.css).
        await new Promise((resolve) => setTimeout(resolve, 300))
        await page.screenshot({ path: path.join(shots, `${demo.id}-${phone.width}.png`) })
      }
      const checksSwipes = isTablet ? demo.desktopOnly : !KEEPS_SWIPES.has(demo.id)
      if (checksSwipes && !(await pageFollowsSwipes(page, phone.width, measured.drawnHeight))) problems.push(`${where}: three swipes up on the demo did not scroll the page`)
      for (const error of errors.splice(0)) problems.push(`${where}: ${error}`)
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
  const missed = faults[fault].widths.filter((width) => !caught.some((problem) => problem.includes(` at ${width} px: `)))
  if (missed.length || unexpected.length) {
    console.error(`home-stage gate FAILED: the ${fault} fault must fail with its declared failure at each of its widths and nothing else; caught: ${caught.length}; missed at: ${missed.join(', ') || 'none'} px; other problems: ${unexpected.join(' | ') || 'none'}`)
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
console.log('home-stage gate PASSED — every demo a phone lists at its real size at 390 and 360 px, and scaled at 820 px')
