// The phone header part of gate:lab-interactions: on a phone, the bar above
// every catalog demo stays one control row with at most two instruction lines.
//
// The bar that wrapped its links into three rows took 160–201 px of a 548 px
// iPhone SE viewport, so Genie's cascade, which needs 527 px, could not fit
// even on a 640 px screen (m2, 2026-12-15).
// The walk steps through the catalog with the bar's own Next control, so a
// broken chain fails too. The header never depends on the demo, so each demo
// frame is answered with a page that only announces it is ready, which lifts
// the site's opening cover.

// One 44 px control row, two 13 px lines at 1.35 (35.1 px), 8 px padding and
// the 1 px rule: 88.1 px. A third line adds 17.55 px.
const PHONE_HEADER_MAX_PX = 89
// The three phone viewports the design was measured on, and the narrowest
// phone width in use, where instruction copy wraps soonest.
const PHONES = [
  { width: 375, height: 548 },
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 320, height: 568 },
]

// siteOpening.ts keeps the shell inert under its cover until the frame says this.
const READY_FRAME = "<!doctype html><script>parent.postMessage('munari-lab:page-ready', location.origin)</script>"

export async function walkPhoneHeader({ browser, server, port, problems }) {
  const { DEMOS } = await server.ssrLoadModule('/src/components/sceneCatalog.ts')
  const page = await browser.newPage()
  try {
    await page.setRequestInterception(true)
    page.on('request', (request) => {
      const demoFrame = request.isNavigationRequest() && request.frame() !== page.mainFrame()
      if (demoFrame) request.respond({ status: 200, contentType: 'text/html', body: READY_FRAME })
      else request.continue()
    })
    for (const { width, height } of PHONES) {
      const viewport = `${width}x${height}`
      await page.setViewport({ width, height, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
      await page.goto(`http://localhost:${port}/?scene=${DEMOS[0].id}`, { waitUntil: 'load' })
      await page.waitForSelector('html:not([data-opening]) .m-bar--compact')
      await page.evaluate(() => document.fonts.ready)
      if (!(await page.evaluate(() => [...document.fonts].some((face) => face.family.replaceAll('"', '') === 'Archivo' && face.status === 'loaded')))) {
        problems.push(`phone header ${viewport}: Archivo did not load, so line wrapping was not measured`)
        return
      }
      for (const [index, { id, title }] of DEMOS.entries()) {
        const shown = await page.waitForFunction(
          (expected) => document.querySelector('.m-bar-title')?.textContent === expected,
          { timeout: 5_000 },
          title,
        ).then(() => true, () => false)
        if (!shown) {
          problems.push(`phone header ${viewport}: the bar never showed ${id}`)
          break
        }
        const { header, frameBottom } = await page.evaluate(() => ({
          header: document.querySelector('.m-bar').getBoundingClientRect().height,
          frameBottom: document.querySelector('.site-frame').getBoundingClientRect().bottom,
        }))
        if (header > PHONE_HEADER_MAX_PX) problems.push(`phone header ${viewport} ${id}: ${header.toFixed(1)} px, over ${PHONE_HEADER_MAX_PX}`)
        if (Math.abs(frameBottom - height) > 0.5) problems.push(`phone header ${viewport} ${id}: the demo frame ends at ${frameBottom.toFixed(1)} px, not the viewport's ${height}`)
        if (index === DEMOS.length - 1) break
        await page.tap('.m-bar-compact a[aria-label^="Next"]')
      }
    }
  } finally {
    await page.close()
  }
}
