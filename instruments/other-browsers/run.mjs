// other-browsers gate — a Surface in Playwright's Firefox and WebKit: it
// mounts, lifts into a three.js scene through snapDOM, counts one click on a
// button there, takes typing in a field, and lands on the page. Nothing
// throws. A `/gpu` Surface, with no WebGPU in either browser, stays on the
// page and takes a click.
//
// The fault this answers: munari 0.8.0 threw `CSSUnitValue is not defined` in
// Firefox whenever a Surface mounted (#422), and every browser check ran in
// Chrome.
//
// Cases run in order, and a browser's later cases need its earlier ones, so
// the first failure of `mount` or `lift` ends that browser's run. A run that
// never reached the scene is a failure, never a skip.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { firefox, webkit } from 'playwright-core'
import { createServer } from 'vite'
import { failureOf, writeFaultReport } from '../faultReport.mjs'
import { armHardDeadline } from '../hardDeadline.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { faultGate } from './faults.mjs'
import { sourcePatches } from './sourcePatches.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const require = createRequire(import.meta.url)
const { browsers: pinned } = JSON.parse(readFileSync(path.join(path.dirname(require.resolve('playwright-core/package.json')), 'browsers.json'), 'utf8'))

const fault = process.env.OTHER_BROWSERS_FAULT || null
if (fault && !Object.hasOwn(faultGate.faults, fault)) throw new Error(`OTHER_BROWSERS_FAULT must be one of ${Object.keys(faultGate.faults).join(', ')}, not ${fault}`)

const CARD = [20, 120, 220]
const TIMEOUT_MS = 15_000

const isCard = (colour) => colour.every((channel, i) => Math.abs(channel - CARD[i]) <= 8)
const cases = []
const launched = []
const deadline = armHardDeadline(import.meta.url, () => Promise.allSettled(launched.map((browser) => browser.close())))
let server

/** The colour the browser drew at a viewport point, read from a screenshot. */
async function pixelAt(page, x, y) {
  const shot = await page.screenshot()
  return page.evaluate(async ({ data, x, y }) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const context = document.createElement('canvas').getContext('2d')
    // The viewport is at device scale 1, so its px are the image's.
    context.drawImage(image, -x, -y)
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
  }, { data: shot.toString('base64'), x, y })
}

/** The tag of the element on top at the centre of `#id`'s page box. */
const centerOf = (page, id) =>
  page.evaluate((id) => {
    const box = document.getElementById(id).getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    return { x, y, top: document.elementFromPoint(x, y)?.tagName }
  }, id)

async function runBrowser(type, base) {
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
    cases.push({ label: `${name} ${label}`, failure })
    console.log(failure === null ? `ok   ${name} ${label}` : `FAIL ${name} ${label}: ${failure}`)
    return failure === null
  }

  const open = async (query, before) => {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
    page.setDefaultTimeout(TIMEOUT_MS)
    page.on('pageerror', (error) => thrown.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error') thrown.push(message.text())
    })
    if (before) await page.addInitScript(before)
    await page.goto(`${base}${query}`)
    await page.waitForFunction(() => window.__otherBrowsers?.ready === true)
    return page
  }

  let page
  const clicks = () => page.evaluate(() => window.__otherBrowsers.clicks)
  const shows = (where) => page.waitForFunction((where) => window.__otherBrowsers.presentation === where, where)

  try {
    const mounted = await check('mount', async () => {
      browser = await type.launch({ headless: true })
      launched.push(browser)
      if (browser.version() !== version) throw new Error(`${name} is ${browser.version()}, and playwright-core names ${version}`)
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
      console.log(`== ${name} ${browser.version()}, WebGL 2: ${renderer}`)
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
      let card
      const deadlineAt = Date.now() + TIMEOUT_MS
      do card = await pixelAt(page, 340, 80)
      while (!isCard(card) && Date.now() < deadlineAt)
      if (!isCard(card)) throw new Error(`the scene draws ${card} where the card is ${CARD}`)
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
        await page.keyboard.type('zz')
        await page.waitForFunction(() => document.activeElement?.id === 'field' && document.activeElement.value === 'zz')
      })

      await check('land', async () => {
        await page.evaluate(() => window.__otherBrowsers.show(false))
        await shows('page')
        await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-munari-surface-element]')).visibility === 'visible'
          && document.getElementById('card').getBoundingClientRect().left === 60)
        await page.waitForFunction(({ x, y }) => document.elementFromPoint(x, y)?.id === 'button', button)
        const before = await clicks()
        await page.mouse.click(button.x, button.y)
        if ((await clicks()) !== before + 1) throw new Error('the landed button did not count one click')
        const value = await page.locator('#field').inputValue()
        if (value !== 'zz') throw new Error(`the landed field holds ${JSON.stringify(value)}`)
      })
    }

    if (browser) {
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
    resolve: {
      alias: {
        '@petepetrash/munari/style.css': path.join(repoRoot, 'packages', 'react', 'src', 'style.css'),
        '@munari/core': path.join(repoRoot, 'packages', 'core', 'src', 'index.ts'),
        '@petepetrash/munari/snapdom': path.join(repoRoot, 'packages', 'react', 'src', 'snapdom.ts'),
        '@petepetrash/munari/gpu': path.join(repoRoot, 'packages', 'react', 'src', 'gpu.ts'),
        '@petepetrash/munari': path.join(repoRoot, 'packages', 'react', 'src', 'index.ts'),
      },
    },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot] } },
  })
  await server.listen()
  const base = `http://127.0.0.1:${server.httpServer.address().port}/`
  for (const type of [firefox, webkit]) await runBrowser(type, base)
} finally {
  await server?.close()
  clearTimeout(deadline)
}

writeFaultReport(fault, cases)
const failed = cases.filter((entry) => entry.failure !== null)
console.log(failed.length ? `\nother-browsers gate: FAIL, ${failed.length} of ${cases.length} cases` : `\nother-browsers gate: PASS, ${cases.length} cases`)
process.exit(failed.length ? 1 : 0)
