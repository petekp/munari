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
// Ownership: this module opens and observes the page. Each gate owns what it waits for and asserts.

export const THREE_URL_RE = /(?:^|\/)(?:three(?:[./_-]|$)|three-mesh-bvh|@react-three)/i

/**
 * Opens `url` in a new page and returns it with the three.js URLs it requested and the page
 * and console errors it raised, both filled as the page runs.
 *
 * @param {import('puppeteer-core').Browser} browser
 * @param {string} url
 * @param {{ width?: number, height?: number, deviceScaleFactor?: number, onError?: (message: string) => void }} [options]
 * @returns {Promise<{ page: import('puppeteer-core').Page, threeUrls: string[], errors: string[] }>}
 */
export async function openGatePage(browser, url, { width = 1280, height = 900, deviceScaleFactor = 2, onError } = {}) {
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
  return { page, threeUrls, errors }
}
