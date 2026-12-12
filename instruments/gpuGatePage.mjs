// A browser page for a gate — opened at a viewport, watched for errors, and sent to its URL.
//
// A gate opens a page by navigating it and nothing else: no request interception. Puppeteer's
// interception routes every request through the Node side, and it stalled the lamp's relief
// worker on its module imports in 7 of 36 hosted-runner loads (paired-capture/run.mjs,
// handoff-fidelity/run.mjs). A fault a gate needs is served by its Vite server. The page
// requests no /favicon.ico, because the lab's index.html declares an empty icon.
//
// The three.js request list is read from a `request` listener, which observes without holding
// a request. The gates that prove a scene loads no three.js assert it stays empty.
//
// Under STRICT_CAPABILITY=1 a page fails to open unless the lab reports the html-in-canvas engine,
// so a gate cannot pass on snapDOM or on the page fallback when the enhanced path was claimed.
// Only gate:gpu checked this before: with snapDOM forced, gpu-wave1, gpu-wave2 and gpu-film passed
// under STRICT_CAPABILITY=1, and gpu-wave3 failed only on a settle timeout (m2, 2026-12-12). A page that tests a fallback opens with `nativeCapture: false`.
//
// Ownership: this module opens and observes the page. Each gate owns what it waits for and asserts.

import { HTML_IN_CANVAS_ENGINE, reportedEngine } from './captureEngineNames.ts'

const strictCapability = process.env.STRICT_CAPABILITY === '1'

export const THREE_URL_RE = /(?:^|\/)(?:three(?:[./_-]|$)|three-mesh-bvh|@react-three)/i

/**
 * Opens `url` in a new page and returns it with the three.js URLs it requested and the page
 * and console errors it raised, both filled as the page runs.
 *
 * @param {import('puppeteer-core').Browser} browser
 * @param {string} url
 * @param {{ width?: number, height?: number, deviceScaleFactor?: number, nativeCapture?: boolean, onError?: (message: string) => void }} [options]
 * @returns {Promise<{ page: import('puppeteer-core').Page, threeUrls: string[], errors: string[] }>}
 */
export async function openGatePage(browser, url, { width = 1280, height = 900, deviceScaleFactor = 2, nativeCapture = true, onError } = {}) {
  const page = await browser.newPage()
  await page.setViewport({ width, height, deviceScaleFactor })
  const threeUrls = []
  const errors = []
  const record = (message) => {
    errors.push(message)
    onError?.(message)
  }
  page.on('request', (request) => {
    if (THREE_URL_RE.test(request.url())) threeUrls.push(request.url())
  })
  page.on('pageerror', (error) => record(`pageerror: ${String(error)}`))
  page.on('console', (message) => {
    if (message.type() === 'error') record(`console.error: ${message.text()}`)
  })
  await page.goto(url, { waitUntil: 'load' })
  if (strictCapability && nativeCapture) await requireHtmlInCanvas(page)
  return { page, threeUrls, errors }
}

async function requireHtmlInCanvas(page) {
  await page.waitForFunction(() => Boolean(window.__munari), { timeout: 10_000 })
  const engine = await reportedEngine(page)
  if (engine !== HTML_IN_CANVAS_ENGINE) {
    throw new Error(`STRICT_CAPABILITY=1 requires the ${HTML_IN_CANVAS_ENGINE} engine, and the lab reports ${engine}`)
  }
}
