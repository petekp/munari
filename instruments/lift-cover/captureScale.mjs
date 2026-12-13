// Capture scale checks — whether a Surface's capture keeps the device scale through a
// sibling's removal, read through the public `useSurfaceCaptureScale`.
//
// The law: a card drawn 1:1 over its page box is captured at the device scale
// (decisions.md #44), and nothing that happens to another Surface may move it. A
// sibling's removal draws the scene before the paint (decisions.md #126). That draw runs
// no frame callbacks, so every mesh in it holds the pose the last frame placed, or its
// default pose if no frame has placed it yet, while React has already committed its new
// size. A density measured from that draw is wrong (decisions.md #129), on m2
// (2026-12-13, DPR 1):
//   mounted  a mesh mounted in the removal's commit, measured at its default pose,
//            dipped to 0.367 x 0.533 and then 0.533 x 0.533 before returning to 1
//   resized  a 320 x 220 card grown to 400 x 260 in the removal's commit, measured at
//            its old pose, dipped to 0.8 x 0.846 for two frames, on both engines
//
// CI judges no pixels on SwiftShader (decisions.md #112), so these checks read the
// scale rather than the blur it causes. The fixture logs every value the hook commits;
// a re-cut that reverts before React renders again is invisible to it, as it is to a
// developer reading the hook.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const SETTLE_DEADLINE_MS = 10_000
// Long enough for a mesh to mount, compile, land and take every density it proposes.
const WATCH_MS = 1500
// A scale this far from the device scale moves the card's longer edge by a whole texel.
const CARD_EDGE_CSS_PX = 400

const SUBJECTS = {
  mounted: { query: 'mounted=1', change: 'removeAndMount', title: 'Mounted Card' },
  resized: { query: 'resized=1', change: 'removeAndResize', title: 'Resized Card' },
}

const describe = (entries) => entries.map(({ scale }) => (scale ? `${scale[0].toFixed(3)} x ${scale[1].toFixed(3)}` : 'null')).join(', ')

/**
 * Mounts Mounted Card's mesh, or grows Resized Card, in the same commit as Removed
 * Card's removal, and reads the card's capture scale until it settles. Every value must
 * be the device scale; under the fault some must not be.
 */
export async function checkCaptureScale({ browser, base, engine, dpr, label, expectOff, subject }) {
  const { query, change, title } = SUBJECTS[subject]
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  const name = `${subject}-capture-scale ${label}`
  const failures = []
  try {
    await page.setViewport({ width: 1300, height: 900, deviceScaleFactor: dpr })
    await page.goto(new URL(`/?removed=1&${query}${engine === 'snapdom' ? '&capture=snapdom' : ''}`, base).href, { waitUntil: 'load' })
    await page.waitForFunction((subject) => window.__rootFixture?.removedCard && window.__captureScales?.[subject]?.some(({ scale }) => scale), { timeout: SETTLE_DEADLINE_MS }, subject)
    await page.evaluate(() => window.__rootFixture.removedCard.lift())
    await sleep(WATCH_MS)
    const before = await page.evaluate((subject) => window.__captureScales[subject].length, subject)
    await page.evaluate((change) => window.__rootFixture.removedCard[change](), change)
    await sleep(WATCH_MS)
    const log = await page.evaluate((subject) => window.__captureScales[subject], subject)
    const read = log.slice(log.findIndex(({ scale }) => scale))
    const off = read.filter(({ scale }) => scale === null || scale.some((s) => Math.abs(s - dpr) * CARD_EDGE_CSS_PX >= 1))
    const line = `${name}: ${title}'s capture scale took ${describe(read)}, ${log.length - before} after the removal`
    if (expectOff && off.length === 0) failures.push(`${name}: under the fault every capture scale stayed at ${dpr}, so this check cannot see the fault`)
    else if (!expectOff && off.length > 0) failures.push(`${name}: ${title}'s capture scale left the device scale ${dpr}: ${describe(off)}`)
    if (errors.length) failures.push(`${name}: the page threw: ${errors.join(' | ')}`)
    return { line, failures }
  } finally {
    await page.close()
  }
}
