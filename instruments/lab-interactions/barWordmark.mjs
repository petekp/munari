// The bar wordmark part of gate:lab-interactions: above a demo, the site bar's
// 3D wordmark draws once and holds still until input in the shell, then
// moves.
//
// Awake from the start, the wordmark morphed through a demo's first 6 s and
// added 1.25 to 1.61 s of main-thread work to it (probe:idle-render shell
// mode, m2, Chrome 159, 5 rounds, 2026-12-15). Its rest clock now starts at
// rest (wordmarkRest.ts). This part counts the animation frames the wordmark
// asks for, by the module that asked, in a quiet window after its first
// drawn frame, then after a mouse move over the bar's title, so a counter
// that sees nothing, or a clock that never wakes, cannot pass. The move stays
// off the wordmark, whose own pointer handler asks for frames without the
// clock. The demo frame is answered with a page that only
// announces it is ready, because the bar never depends on the demo.

// After the wordmark first draws, observers and the resize it triggers may
// ask for a frame or two before it settles.
const SETTLE_MS = 500
// Inside the 6 s a clock that starts awake would run (restClock.ts defaults).
const QUIET_MS = 2000
const AWAKE_MS = 1000
const READY_TIMEOUT_MS = 30_000
// siteOpening.ts keeps the shell inert under its cover until the frame says this.
const READY_FRAME = "<!doctype html><script>parent.postMessage('munari-lab:page-ready', location.origin)</script>"

function countWordmarkFrames() {
  window.__wordmarkFrames = 0
  const request = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = (callback) => {
    if (new Error().stack?.includes('wordmarkScene')) window.__wordmarkFrames++
    return request(callback)
  }
}

export async function walkBarWordmark({ server, browser, port }) {
  const { DEMOS } = await server.ssrLoadModule('/src/components/sceneCatalog.ts')
  const problems = []
  const page = await browser.newPage()
  try {
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 })
    await page.setRequestInterception(true)
    page.on('request', (request) => {
      const demoFrame = request.isNavigationRequest() && request.frame() !== page.mainFrame()
      if (demoFrame) request.respond({ status: 200, contentType: 'text/html', body: READY_FRAME })
      else request.continue()
    })
    await page.evaluateOnNewDocument(countWordmarkFrames)
    await page.goto(`http://localhost:${port}/?scene=${DEMOS[0].id}`, { waitUntil: 'load' })
    const drawn = await page.waitForSelector('.site-bar-logo .munari-logo[data-ready]', { timeout: READY_TIMEOUT_MS }).then(() => true, () => false)
    if (!drawn) return [`bar wordmark: never drew its first frame within ${READY_TIMEOUT_MS} ms`]
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS))
    const framesIn = async (ms) => {
      const before = await page.evaluate(() => window.__wordmarkFrames)
      await new Promise((resolve) => setTimeout(resolve, ms))
      return (await page.evaluate(() => window.__wordmarkFrames)) - before
    }
    const quiet = await framesIn(QUIET_MS)
    if (quiet > 0) problems.push(`bar wordmark: asked for ${quiet} frames in ${QUIET_MS} ms with no input after its first frame, where it should hold still`)
    const title = await page.$eval('.m-bar-title', (element) => { const { left, top, width, height } = element.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 } })
    await page.mouse.move(title.x - 20, title.y)
    await page.mouse.move(title.x + 20, title.y, { steps: 4 })
    const awake = await framesIn(AWAKE_MS)
    if (awake === 0) problems.push(`bar wordmark: asked for no frames in ${AWAKE_MS} ms after a mouse move over the bar's title, so its clock never woke or the counter saw nothing`)
  } finally {
    await page.close()
  }
  return problems
}
