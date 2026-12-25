// chrome-over-canvas gate — page UI painted above a `pointerMode="surfaces"`
// canvas keeps its presses where it overlaps a Surface, on both bindings.
//
// The law: a pointer gate picks a press's owner by casting a ray at the scene,
// which knows nothing about what the browser paints at the same point. It must
// ask the browser before it claims the press.
//
// The fault: on 2026-08-23 the three.js gate claimed presses on a tuning panel
// over a mesh and swallowed their clicks. Hover kept working, so the buttons
// highlighted and would not activate.
//
// Each case proves its overlap first: on a page of its own, with the button
// hidden, the same input at the same point must reach the Surface.
//
// Ownership: main.tsx records what was heard, this runner sends trusted input
// and judges it, faults.mjs says which cases each fault must fail.
// Limits: it sends presses only, so wheel and hover over page UI are unchecked.
// Every case uses HTML-in-canvas and `pointerRoute="relay"`, never snapDOM.
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { failureOf, writeFaultReport } from '../faultReport.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { sourcePatches } from './sourcePatches.mjs'
import { faultGate } from './faults.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const chromePath = findChrome()
const strict = process.env.STRICT_CAPABILITY === '1'
const fault = process.env.CHROME_OVER_CANVAS_FAULT || null
const faultNames = Object.values(faultGate.faults).map((declared) => declared.env.CHROME_OVER_CANVAS_FAULT)
if (fault && !faultNames.includes(fault)) throw new Error(`CHROME_OVER_CANVAS_FAULT must be one of ${faultNames.join(', ')}, not ${fault}`)

const WAIT_MS = 15_000
// A stolen press leaves the button's click missing, so this wait runs out on
// every faulted case.
const CLICK_MS = 2_000
const MOUSE_PRESS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']
const TOUCH_PRESS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click']

function skip(reason) {
  const message = `chrome-over-canvas gate SKIPPED: ${reason}`
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : message)
  process.exit(strict ? 1 : 0)
}

/** The inputs a case can send, each at a point, and the events a button hears from it. */
const INPUTS = {
  rested: {
    expected: MOUSE_PRESS,
    async send(page, { x, y }, overButton) {
      await page.mouse.move(x, y)
      if (overButton) await page.waitForFunction(() => window.__chrome.rested, { timeout: WAIT_MS })
      await page.mouse.down()
      await page.mouse.up()
    },
  },
  // `page.mouse` cannot press at a point it has not moved to.
  cold: {
    expected: MOUSE_PRESS,
    async send(page, { x, y }) {
      const session = await page.createCDPSession()
      const press = { x, y, button: 'left', clickCount: 1 }
      await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, ...press })
      await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', buttons: 0, ...press })
      await session.detach()
    },
  },
  touch: {
    expected: TOUCH_PRESS,
    async send(page, { x, y }) {
      await page.touchscreen.tap(x, y)
    },
  },
}

const CASES = [
  { name: 'mouse rested on the button', button: 'overlap', input: 'rested', overSurface: true },
  { name: 'press with no earlier move', button: 'overlap', input: 'cold', overSurface: true },
  { name: 'touch tap', button: 'overlap', input: 'touch', overSurface: true },
  { name: 'press after a Surface click', button: 'overlap', input: 'rested', overSurface: true, afterSurfaceClick: true },
  { name: 'button clear of the Surface', button: 'clear', input: 'rested', overSurface: false },
]

async function withPage(browser, url, input, run) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  try {
    await page.setViewport({ width: 800, height: 600, hasTouch: input === 'touch' })
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__chrome?.presentation === 'scene', { timeout: WAIT_MS })
    const result = await run(page)
    if (errors.length) throw new Error(`page errors: ${errors.join('; ')}`)
    return result
  } finally {
    await page.close()
  }
}

const centerOf = (page, id) =>
  page.evaluate((target) => {
    const box = document.getElementById(target).getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  }, id)

/** Resolves once `done` holds in the page, or after `CLICK_MS`; the caller judges what was recorded. */
async function settle(page, done, arg) {
  try {
    await page.waitForFunction(done, { timeout: CLICK_MS }, arg)
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error
  }
}

/** With the button hidden, the input reaches the Surface exactly when the case says it is over one. */
async function proveOverlap(browser, url, { button, input, overSurface }) {
  await withPage(browser, url, input, async (page) => {
    const point = await centerOf(page, button)
    await page.evaluate((id) => { document.getElementById(id).style.visibility = 'hidden' }, button)
    await INPUTS[input].send(page, point, false)
    if (overSurface) await settle(page, () => window.__chrome.surfaceClicks > 0)
    const clicks = await page.evaluate(() => window.__chrome.surfaceClicks)
    if (clicks !== Number(overSurface))
      throw new Error(`apparatus: with the button hidden the Surface counted ${clicks} click(s), not ${Number(overSurface)}`)
  })
}

/** Where the Surface shows its content button: BOX plus the button's place in it (main.tsx). */
const CONTENT_POINT = { x: 140, y: 140 }

async function clickContent(page) {
  await page.mouse.move(CONTENT_POINT.x, CONTENT_POINT.y)
  await page.waitForFunction(({ x, y }) => document.elementFromPoint(x, y)?.tagName === 'CANVAS', { timeout: WAIT_MS }, CONTENT_POINT)
  await page.mouse.down()
  await page.mouse.up()
  await settle(page, () => window.__chrome.contentClicks > 0)
  const clicks = await page.evaluate(() => window.__chrome.contentClicks)
  if (clicks !== 1) throw new Error(`the content button counted ${clicks} clicks through the scene, not 1`)
}

const surfaceHeard = (page) =>
  page.evaluate(() => ({ presses: window.__chrome.surfacePresses, clicks: window.__chrome.surfaceClicks }))

async function pressPageButton(browser, url, { button, input, overSurface, afterSurfaceClick }) {
  await proveOverlap(browser, url, { button, input, overSurface })
  await withPage(browser, url, input, async (page) => {
    const point = await centerOf(page, button)
    if (afterSurfaceClick) await clickContent(page)
    const earlier = await surfaceHeard(page)
    const before = await page.evaluate(({ id, x, y }) => ({
      onTop: document.elementFromPoint(x, y)?.id === id,
      canvasClear: document.querySelector('canvas')?.style.pointerEvents === 'none',
    }), { id: button, ...point })
    if (!before.onTop) throw new Error('apparatus: the button is not what elementFromPoint returns at its centre')
    if (!afterSurfaceClick && !before.canvasClear) throw new Error('apparatus: the canvas was taking the pointer before any input')
    await INPUTS[input].send(page, point, true)
    await settle(page, (name) => window.__chrome.heard[name].includes('click'), button)
    const heard = await page.evaluate((name) => window.__chrome.heard[name], button)
    const now = await surfaceHeard(page)
    const presses = now.presses - earlier.presses
    const clicks = now.clicks - earlier.clicks
    const record = `the button heard [${heard.join(' ')}] and the Surface ${presses} press(es) and ${clicks} click(s)`
    if (presses > 0 || clicks > 0) throw new Error(`the Surface took the press: ${record}`)
    if (heard.join(' ') !== INPUTS[input].expected.join(' ')) throw new Error(record)
  })
}

async function pressContent(browser, url) {
  await withPage(browser, url, 'rested', clickContent)
}

if (!chromePath) skip('no Chrome executable found (set CHROME_PATH)')

let browser
let server
const cases = []
const deadline = setTimeout(() => {
  console.error('chrome-over-canvas gate: hard 120s deadline hit')
  browser?.process()?.kill('SIGKILL')
  process.exit(1)
}, 120_000)

try {
  browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--enable-features=CanvasDrawElement',
      '--enable-unsafe-swiftshader',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
  })
  const probe = await browser.newPage()
  const capable = await probe.evaluate(() => 'drawElementImage' in document.createElement('canvas').getContext('2d'))
  await probe.close()
  if (!capable) {
    await browser.close()
    skip(`Chrome at ${chromePath} has no drawElementImage`)
  }

  server = await createServer({
    configFile: false,
    root: here,
    logLevel: 'warn',
    plugins: [sourcePatchPlugin('chrome-over-canvas', sourcePatches, () => ({ fault }))],
    resolve: {
      alias: {
        '@petepetrash/munari/style.css': path.join(repoRoot, 'packages', 'react', 'src', 'style.css'),
        '@munari/core': path.join(repoRoot, 'packages', 'core', 'src', 'index.ts'),
        '@petepetrash/munari/gpu': path.join(repoRoot, 'packages', 'react', 'src', 'gpu.ts'),
        '@petepetrash/munari': path.join(repoRoot, 'packages', 'react', 'src', 'index.ts'),
      },
    },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot, here] } },
  })
  await server.listen()
  const port = server.config.server.port ?? server.httpServer.address().port

  console.log('chrome-over-canvas:')
  for (const [name, binding] of [['three.js', 'three'], ['/gpu', 'gpu']]) {
    const url = `http://127.0.0.1:${port}/?binding=${binding}`
    const runs = [
      ...CASES.map((c) => [c.name, () => pressPageButton(browser, url, c)]),
      ['click in the Surface content', () => pressContent(browser, url)],
    ]
    for (const [caseName, run] of runs) {
      const label = `${caseName}, ${name}`
      const failure = await run().then(() => null, failureOf)
      cases.push({ label, failure })
      console.log(`  ${failure ? 'FAIL' : 'ok  '} ${label}${failure ? `: ${failure}` : ''}`)
    }
  }

  if (cases.some(({ failure }) => failure)) {
    console.error('chrome-over-canvas gate FAILED')
    process.exitCode = 1
  } else console.log('chrome-over-canvas gate PASSED')
} catch (error) {
  console.error(`chrome-over-canvas gate FAILED: ${failureOf(error)}`)
  process.exitCode = 1
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}
writeFaultReport(fault, cases)
