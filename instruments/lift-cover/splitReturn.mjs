// Split return check — whether a canvas draws again before the paint when a lifted
// Surface returns to the page outside a frame while one of its parts stays in the scene.
//
// The law: when Split Card's right part loses its presenter after a frame's draw, Split
// Card returns to the page, and its left mesh still shows its last color on the canvas.
// The canvas must draw again before the next paint, or the left part shows twice: on the
// canvas and on the page (decisions/surface-removal.md, #126). With every frame queued, a
// removal draw that ran before the presenter check used the one draw allowed past the
// in-flight limit, and the return's own redraw waited a frame (m2, 2026-12-15).
//
// The fixture (root-fixture/splitCard.tsx) arms the removal and reads the result in a
// later callback of the same frame; this module drives it and judges the record.
import { SETTLE_DEADLINE_MS, settle } from './removedSurface.mjs'

/**
 * Lifts Split Card, then in the frame's own task after a draw takes its right part's
 * presenter away, and Split Card returns to the page. Before the next frame the canvas
 * must draw outside a frame with Split Card's page showing, or the paint shows the left
 * part twice: on the canvas and on the page.
 *
 * `presenter: 'manual'` releases a manual presenter, so only the page's return asks for
 * that draw. `presenter: 'mesh'` with `behind` unmounts Removed Card's mesh and then
 * Split Card's right mesh in one commit while the canvas counts its frames as all
 * queued. Removed Card's removal draw is queued before Split Card's presenter check and
 * is the only draw before the paint, so it must show the return. `behind: 'held'` does
 * that removal in a task of its own while the canvas waits for the GPU. Under the undrawn fault the canvas must not
 * draw; under a fault that keeps the hold, the page must stay held.
 */
function splitReturnQuery(presenter, behind, engine) {
  const cards = presenter === 'manual' ? 'manual' : '1&removed=1'
  const waiting = behind ? `&behind=${behind === 'held' ? 'held' : '1'}` : ''
  return `/?split=${cards}${waiting}${engine === 'snapdom' ? '&capture=snapdom' : ''}`
}

function splitReturnFailure(name, { pageShown, drewAfterReturn, sameFrame, waited }, { behind, expectUndrawn, expectHeld }) {
  if (behind === 'held' && !waited) return `${name}: the canvas was not waiting for the GPU at the removal, so the removal checked nothing`
  if (!sameFrame) return `${name}: the read came a frame after the removal, so a paint between went unchecked`
  if (expectHeld) return pageShown ? `${name}: under the fault Split Card's page showed, so this check cannot see the fault` : null
  if (!pageShown) return `${name}: Split Card's page was still held after its right part's presenter left, so the removal checked nothing`
  if (expectUndrawn && drewAfterReturn) return `${name}: under the fault the canvas drew after Split Card's return, so this check cannot see the fault`
  if (!expectUndrawn && !drewAfterReturn) return `${name}: the canvas did not draw after Split Card returned to the page, so the next paint shows its left part on both`
  return null
}

export async function checkSplitReturn({ browser, base, engine, dpr, label, presenter, behind, expectUndrawn, expectHeld }) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  const name = `split-return-${presenter}${behind ? `-${behind}` : ''} ${label}`
  const failures = []
  try {
    await page.setViewport({ width: 1300, height: 900, deviceScaleFactor: dpr })
    await page.goto(new URL(splitReturnQuery(presenter, behind, engine), base).href, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__rootFixture?.splitRemoval, { timeout: SETTLE_DEADLINE_MS })
    const withRemoved = presenter === 'mesh'
    await page.evaluate((withRemoved) => {
      window.__rootFixture.lift(true)
      if (withRemoved) window.__rootFixture.removedCard.lift()
    }, withRemoved)
    const held = await page.waitForFunction((withRemoved) => document.querySelector('.slot.split [data-munari-held]') !== null && (!withRemoved || document.querySelector('.slot.removed [data-munari-held]') !== null), { timeout: SETTLE_DEADLINE_MS }, withRemoved).then(() => true, () => false)
    if (!held) return { line: `${name}: a lifted card never left the page`, failures: [`${name}: Split Card or Removed Card never left the page after its lift, so the removal checked nothing`] }
    if (!await settle(page)) return { line: `${name}: the canvas never went idle`, failures: [`${name}: the canvas never went idle`] }
    await page.evaluate(() => window.__rootFixture.splitRemoval.afterDraw())
    const { pageShown, drewAfterReturn, sameFrame, held: waited } = await (await page.waitForFunction(() => window.__splitRemoval, { timeout: SETTLE_DEADLINE_MS })).jsonValue()
    const line = `${name}: Split Card's page ${pageShown ? 'showed' : 'was held'} and the canvas ${drewAfterReturn ? 'drew' : 'did not draw'} outside a frame after its return`
    const failure = splitReturnFailure(name, { pageShown, drewAfterReturn, sameFrame, waited }, { behind, expectUndrawn, expectHeld })
    if (failure) failures.push(failure)
    if (errors.length) failures.push(`${name}: the page threw: ${errors.join(' | ')}`)
    return { line, failures }
  } finally {
    await page.close()
  }
}
