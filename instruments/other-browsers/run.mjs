// other-browsers gate — a Surface in Playwright's Firefox and WebKit: it
// mounts, lifts into a three.js scene through snapDOM, counts one click on a
// button there, takes typing in a field, and lands on the page. Nothing
// throws. A `/gpu` Surface, with no WebGPU in either browser, stays on the
// page and takes a click. Typing in a field listed in `isolatedTextInputs`
// draws what a full capture draws (isolatedFieldCase.mjs).
//
// The fault this answers: munari 0.8.0 threw `CSSUnitValue is not defined`
// whenever a Surface mounted in Firefox 160 or older, the ESR included (#422),
// and every browser check ran in Chrome. The `lift` case answers a second
// one: Safari drew the positioned content of a Surface at half size when its
// box was not a whole number of CSS px (2026-12-27).
//
// Cases run in order, and a browser's later cases need its earlier ones, so
// the first failure of `mount` or `lift` ends that browser's run. A run that
// never reached the scene is a failure, never a skip.
//
// Install the browsers once with npx --no -- playwright-core install firefox webkit
// (add --with-deps on Linux).
//
// Limits: it says nothing about sharpness, placement or timing, and misses an
// error raised after a page has unmounted, and library warnings. The run with
// Typed OM off stands in for Firefox 160 and older; it is not that browser.
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { firefox, webkit } from 'playwright-core'
import { createServer } from '../checkServer.mjs'
import { failureOf, writeFaultReport } from '../faultReport.mjs'
import { armHardDeadline } from '../hardDeadline.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { faultGate } from './faults.mjs'
import { typeInIsolatedField } from './isolatedFieldCase.mjs'
import { sourcePatches } from './sourcePatches.mjs'
import { sourceAliases } from '../sourceAliases.mjs'

// Headless Firefox gets no WebGL 2 context on a Linux machine with no GPU, and
// Firefox with a window gets Mesa's software one (hosted runner, 2026-12-22;
// `webgl.force-enabled` changed neither). So on Linux it runs with a window, on
// a virtual display when there is none.
const onLinux = process.platform === 'linux'
if (onLinux && !process.env.DISPLAY) {
  const run = spawnSync('xvfb-run', ['-a', process.execPath, ...process.argv.slice(1)], { stdio: 'inherit' })
  if (run.error) throw run.error
  process.exit(run.status ?? 1)
}

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const require = createRequire(import.meta.url)
const { browsers: pinned } = JSON.parse(readFileSync(path.join(path.dirname(require.resolve('playwright-core/package.json')), 'browsers.json'), 'utf8'))

const fault = process.env.OTHER_BROWSERS_FAULT || null
if (fault && !Object.hasOwn(faultGate.faults, fault)) throw new Error(`OTHER_BROWSERS_FAULT must be one of ${Object.keys(faultGate.faults).join(', ')}, not ${fault}`)

const CARD = [20, 120, 220]
const TYPED = 'wwwwww'
const TIMEOUT_MS = 15_000
// Above 1, or a capture drawn at one texel per CSS px looks right.
const DEVICE_SCALE = 2

const isCard = (colour) => colour.every((channel, i) => Math.abs(channel - CARD[i]) <= 8)
// Firefox runs twice. 160 and older, the ESR 153 among them, have no CSS Typed
// OM, and the pref stands in for them.
const RUNS = [
  { label: 'firefox', type: firefox },
  { label: 'firefox without Typed OM', type: firefox, withoutTypedOm: true },
  { label: 'webkit', type: webkit },
]

const cases = []
const launched = []
const deadline = armHardDeadline(import.meta.url, () => Promise.allSettled(launched.map((browser) => browser.close())))
let server

/** The pixels the browser drew in a viewport box, as RGB triples read from a screenshot. */
async function pixelsIn(page, x, y, width, height) {
  const shot = await page.screenshot()
  return page.evaluate(async ({ data, x, y, width, height }) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const context = document.createElement('canvas').getContext('2d')
    context.drawImage(image, -x, -y, innerWidth, innerHeight)
    const rgba = context.getImageData(0, 0, width, height).data
    return Array.from({ length: width * height }, (_, i) => [...rgba.slice(i * 4, i * 4 + 3)])
  }, { data: shot.toString('base64'), x, y, width, height })
}

const pixelAt = async (page, x, y) => (await pixelsIn(page, x, y, 1, 1))[0]

/** Why the card, its button and its field are not all drawn at their page positions, or null. */
async function undrawn(page, controls) {
  const card = await pixelAt(page, 340, 80)
  if (!isCard(card)) return `draws ${card} where the card is ${CARD}`
  for (const { x, y } of controls) if (isCard(await pixelAt(page, x, y))) return `draws no control at ${x},${y}`
  return null
}

/** Ink where the field's first characters go, clear of an empty field's caret. */
const fieldInk = async (page, field) =>
  (await pixelsIn(page, field.x - 88, field.y - 8, 40, 16)).filter(([r, g, b]) => r + g + b < 384).length

/** Polls `read` until it returns null or the time runs out, and returns its last answer. */
async function settle(read) {
  const deadlineAt = Date.now() + TIMEOUT_MS
  let why
  do why = await read()
  while (why !== null && Date.now() < deadlineAt)
  return why
}

/** The tag of the element on top at the centre of `#id`'s page box. */
const centerOf = (page, id) =>
  page.evaluate((id) => {
    const box = document.getElementById(id).getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    return { x, y, top: document.elementFromPoint(x, y)?.tagName }
  }, id)

/** Unmounts the page, so what a Surface throws on the way out fails the case. */
async function unmount(page) {
  await page.evaluate(() => window.__otherBrowsers.unmount())
  await page.waitForFunction(() => !document.getElementById('card'))
}

async function runBrowser({ label: subject, type, withoutTypedOm = false }, base) {
  const name = type.name()
  const version = pinned.find((entry) => entry.name === name).browserVersion
  const thrown = []
  let browser

  // Runs one case. Anything thrown or logged as an error during it fails it.
  const check = async (label, run) => {
    let failure = null
    try {
      await run()
    } catch (error) {
      failure = failureOf(error)
    }
    const errors = thrown.splice(0)
    if (errors.length) failure = [...errors, failure].filter(Boolean).join('; ')
    cases.push({ label: `${subject} ${label}`, failure })
    console.log(failure === null ? `ok   ${subject} ${label}` : `FAIL ${subject} ${label}: ${failure}`)
    return failure === null
  }

  const load = async (address, before) => {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: DEVICE_SCALE })
    page.setDefaultTimeout(TIMEOUT_MS)
    page.on('pageerror', (error) => thrown.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error') thrown.push(message.text())
    })
    if (before) await page.addInitScript(before)
    await page.goto(`${base}${address}`)
    return page
  }
  const open = async (query, before) => {
    const page = await load(query, before)
    await page.waitForFunction(() => window.__otherBrowsers?.ready === true)
    return page
  }

  let page
  const clicks = () => page.evaluate(() => window.__otherBrowsers.clicks)
  const shows = (where) => page.waitForFunction((where) => window.__otherBrowsers.presentation === where, where)

  try {
    const mounted = await check('mount', async () => {
      browser = await type.launch({ headless: !(onLinux && name === 'firefox'), ...(withoutTypedOm && { firefoxUserPrefs: { 'layout.css.typed-om.enabled': false } }) })
      launched.push(browser)
      if (browser.version() !== version) throw new Error(`${name} is ${browser.version()}, and playwright-core names ${version}`)
      // Read on a blank page, so a browser that still has Typed OM fails here and not in a Surface.
      const blank = await browser.newPage()
      const typedOm = await blank.evaluate(() => 'computedStyleMap' in Element.prototype || 'CSSUnitValue' in window)
      await blank.close()
      if (typedOm === withoutTypedOm) throw new Error(`Typed OM is ${typedOm ? 'present' : 'absent'}`)
      page = await open('')
      const agent = await page.evaluate(() => navigator.userAgent)
      const engine = name === 'firefox' ? /Firefox\// : /AppleWebKit\/(?!.*Chrome)/
      if (!engine.test(agent)) throw new Error(`not ${name}: ${agent}`)
      const renderer = await page.evaluate(() => {
        const gl = document.createElement('canvas').getContext('webgl2')
        if (!gl) return null
        const info = gl.getExtension('WEBGL_debug_renderer_info')
        return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
      })
      console.log(`== ${subject} ${browser.version()}, WebGL 2: ${renderer}`)
      if (renderer === null) throw new Error('no WebGL 2 context')
      await page.locator('#button').waitFor()
      const card = await pixelAt(page, 340, 80)
      if (!isCard(card)) throw new Error(`the page card draws ${card}, not ${CARD}`)
    })

    // Where the page draws the button and the field. A lift parks the live
    // content off screen, so these are read before it.
    let button, field

    // The live card is parked off screen and the page's copy is hidden, so the
    // card's colour can only come from the scene.
    const lifted = mounted && await check('lift', async () => {
      button = await centerOf(page, 'button')
      field = await centerOf(page, 'field')
      await page.evaluate(() => window.__otherBrowsers.show(true))
      await shows('scene')
      await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-munari-surface-element]')).visibility === 'hidden'
        && document.getElementById('card').getBoundingClientRect().right < 0)
      const why = await settle(() => undrawn(page, [button, field]))
      if (why) throw new Error(`the scene ${why}`)
      // The canvas takes the mouse only once it is over the Surface.
      await page.mouse.move(button.x, button.y)
      await page.waitForFunction(({ x, y }) => document.elementFromPoint(x, y)?.tagName === 'CANVAS', button)
    })

    if (lifted) {
      await check('click', async () => {
        await page.mouse.click(button.x, button.y)
        // The relay delivers its click inside the release, so the count is final.
        const [count, down] = await page.evaluate(() => [window.__otherBrowsers.clicks, window.__otherBrowsers.lastDown])
        if (down !== 'CANVAS') throw new Error(`the press reached ${down}, not the canvas`)
        if (count !== 1) throw new Error(`one click in the scene counted ${count} times`)
      })

      await check('type', async () => {
        await page.mouse.click(field.x, field.y)
        if (await fieldInk(page, field)) throw new Error('the empty field already shows ink')
        await page.keyboard.type(TYPED)
        await page.waitForFunction((typed) => document.activeElement?.id === 'field' && document.activeElement.value === typed, TYPED)
        const why = await settle(async () => ((await fieldInk(page, field)) ? null : 'the scene field does not show the typed text'))
        if (why) throw new Error(why)
      })

      await check('land', async () => {
        await page.evaluate(() => window.__otherBrowsers.show(false))
        await shows('page')
        await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-munari-surface-element]')).visibility === 'visible'
          && document.getElementById('card').getBoundingClientRect().left === 60)
        await page.waitForFunction(({ x, y }) => document.elementFromPoint(x, y)?.id === 'button', button)
        const why = await settle(() => undrawn(page, [button, field]))
        if (why) throw new Error(`the landed page ${why}`)
        // Read again here, so a click delivered late in the scene still counts.
        const before = await clicks()
        if (before > 1) throw new Error(`one click in the scene counted ${before} times by landing`)
        await page.mouse.click(button.x, button.y)
        if ((await clicks()) !== before + 1) throw new Error('the landed button did not count one click')
        const value = await page.locator('#field').inputValue()
        if (value !== TYPED) throw new Error(`the landed field holds ${JSON.stringify(value)}`)
        await unmount(page)
      })
    }

    if (browser) {
      // Closed first, so what the three.js page still logs cannot fail the /gpu case.
      await page?.close()
      thrown.length = 0
      await check('gpu', async () => {
        // Playwright's WebKit has a WebGPU adapter on macOS and none on Linux,
        // so the page is given none wherever it has `navigator.gpu`.
        page = await open('?binding=gpu', () => {
          if (navigator.gpu) navigator.gpu.requestAdapter = async () => null
        })
        // Asked to show in the scene from the start, so the refusal is what keeps it on the page.
        await page.waitForFunction(() => window.__otherBrowsers.refusal === 'adapter-unavailable')
        const { x, y, top } = await centerOf(page, 'button')
        if (top !== 'BUTTON') throw new Error(`${top} is over the button`)
        await page.mouse.click(x, y)
        const [count, presentation] = await page.evaluate(() => [window.__otherBrowsers.clicks, window.__otherBrowsers.presentation])
        if (presentation !== 'page') throw new Error(`the /gpu Surface shows ${presentation}`)
        if (count !== 1) throw new Error(`one click on the page counted ${count} times`)
        await unmount(page)
      })

      await page?.close()
      thrown.length = 0
      await check('isolated field', async () => {
        page = await load('isolatedField.html')
        await typeInIsolatedField(page)
      })
    }
  } finally {
    await browser?.close()
  }
}

try {
  server = await createServer({
    configFile: false,
    root: here,
    logLevel: 'warn',
    plugins: [sourcePatchPlugin('other-browsers', sourcePatches, () => ({ fault }))],
    resolve: { alias: sourceAliases(repoRoot) },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot] } },
  })
  await server.listen()
  const base = `http://127.0.0.1:${server.httpServer.address().port}/`
  for (const run of RUNS) await runBrowser(run, base)
} finally {
  await server?.close()
  clearTimeout(deadline)
}

writeFaultReport(fault, cases)
const failed = cases.filter((entry) => entry.failure !== null)
console.log(failed.length ? `\nother-browsers gate: FAIL, ${failed.length} of ${cases.length} cases` : `\nother-browsers gate: PASS, ${cases.length} cases`)
process.exit(failed.length ? 1 : 0)
