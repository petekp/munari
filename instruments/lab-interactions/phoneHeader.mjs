// The phone header part of gate:lab-interactions: on a phone, the bar above
// every demo it lists stays one control row with at most two instruction lines.
// On a sideways phone, which is short of height, it stays the one row.
//
// The bar that wrapped its links into three rows took 160–201 px of a 548 px
// iPhone SE viewport, so Genie's cascade, which needs 527 px, could not fit
// even on a 640 px screen (m2, 2026-12-15).
// The walk steps through the catalog with the bar's own Next control, so a
// broken chain fails too. The header never depends on the demo, so each demo
// frame is answered with a page that only announces it is ready, which lifts
// the site's opening cover.

import { answerDemoFrames } from './demoFrames.mjs'

// One 44 px control row, two 13 px lines at 1.35 (35.1 px), 8 px padding and
// the 1 px rule: 88.1 px. A third line adds 17.55 px.
const PHONE_HEADER_MAX_PX = 89
// The 44 px control row and the 1 px rule. Two instruction lines fit in it.
const SIDEWAYS_HEADER_MAX_PX = 45
// The three phone viewports the design was measured on, and the narrowest
// phone width in use, where instruction copy wraps soonest.
const PHONES = [
  { width: 375, height: 548, maxPx: PHONE_HEADER_MAX_PX },
  { width: 360, height: 640, maxPx: PHONE_HEADER_MAX_PX },
  { width: 390, height: 844, maxPx: PHONE_HEADER_MAX_PX },
  { width: 320, height: 568, maxPx: PHONE_HEADER_MAX_PX },
  // An iPhone 17 and a 17 Pro Max on their side, with Safari's bar.
  { width: 844, height: 340, maxPx: SIDEWAYS_HEADER_MAX_PX },
  { width: 956, height: 390, maxPx: SIDEWAYS_HEADER_MAX_PX },
]

export async function walkPhoneHeader({ browser, server, port, problems }) {
  const { DEMOS } = await server.ssrLoadModule('/src/components/sceneCatalog.ts')
  const listed = DEMOS.filter((demo) => !demo.desktopOnly)
  const page = await browser.newPage()
  try {
    await answerDemoFrames(page)
    for (const { width, height, maxPx } of PHONES) {
      const viewport = `${width}x${height}`
      await page.setViewport({ width, height, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
      await page.goto(`http://localhost:${port}/?scene=${listed[0].id}`, { waitUntil: 'load' })
      await page.waitForSelector('html:not([data-opening]) .m-bar--compact')
      await page.evaluate(() => document.fonts.ready)
      if (!(await page.evaluate(() => [...document.fonts].some((face) => face.family.replaceAll('"', '') === 'Archivo' && face.status === 'loaded')))) {
        problems.push(`phone header ${viewport}: Archivo did not load, so line wrapping was not measured`)
        return
      }
      for (const [index, { id, title }] of listed.entries()) {
        // Puppeteer's own 30 s limit: this check judges the header's layout, not
        // how soon a busy runner draws it.
        const waitFailure = await page.waitForFunction(
          (expected) => document.querySelector('.m-bar-title')?.textContent === expected,
          {},
          title,
        ).then(() => null, (error) => error.message)
        if (waitFailure !== null) {
          const shown = await page.evaluate(() => `${document.querySelector('.m-bar-title')?.textContent ?? 'no title'} at ${location.search}`).catch((error) => error.message)
          problems.push(`phone header ${viewport}: the bar never showed ${id} (${waitFailure}; it shows ${shown})`)
          break
        }
        const { header, frameBottom } = await page.evaluate(() => ({
          header: document.querySelector('.m-bar').getBoundingClientRect().height,
          frameBottom: document.querySelector('.site-frame').getBoundingClientRect().bottom,
        }))
        if (header > maxPx) problems.push(`phone header ${viewport} ${id}: ${header.toFixed(1)} px, over ${maxPx}`)
        if (Math.abs(frameBottom - height) > 0.5) problems.push(`phone header ${viewport} ${id}: the demo frame ends at ${frameBottom.toFixed(1)} px, not the viewport's ${height}`)
        if (index === listed.length - 1) break
        await page.tap('.m-bar-compact a[aria-label^="Next"]')
      }
    }
  } finally {
    await page.close()
  }
}
