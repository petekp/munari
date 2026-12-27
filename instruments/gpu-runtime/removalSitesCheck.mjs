// Removal sites check — a lifted /gpu Surface whose presenter goes while the
// Surface stays, and a reveal released in the task of a removal.
//
// `removalSitesFixture.tsx` holds the sampler and reveal pages, and
// `canvasMoveFixture.tsx` the move page; `run.mjs` owns the browser. A sampler
// or reveal case removes the presenter in a microtask after a frame's draw,
// reads the page and the canvas's draw count as that task ends, before its
// paint, and reads them again 30 frames later with the composited pixel at the
// Surface (`removalDrawModeChecks.mjs` holds the drawInScene cases). A move
// case changes a Surface's canvasId in a task of its own and reads its page
// slot in that task and in each of the next 30 frames.

import assert from 'node:assert/strict'
import { waitForCanvasCondition, waitForCanvasFrameAfter } from '../gpuSettle.mjs'
import { openLifted } from './canvasMoveCheck.mjs'
import { runTrackingCases } from './elementSurfaceTracking.mjs'
import { checkDrawOff, checkDrawOnPending } from './removalDrawModeChecks.mjs'
import { cardShown, FRAME_WAIT_MS, openFixture, readStats, removeAfterDraw, settle } from './removalSitesPage.mjs'

export { removalSitesFixturePlugin } from './removalSitesPage.mjs'

/**
 * A sampler moved off the canvas is culled: it stays lifted and draws nothing
 * (decisions.md #126). Sampled stays lifted with it, so neither Surface's
 * presentation changes, and the sampler shows Sampled again once it is back.
 */
async function checkSamplerCulled(browser, baseUrl, { engine, dpr }) {
  const name = `sampler cull ${engine} @${dpr}x`
  const errors = []
  const page = await openFixture(browser, baseUrl, `mode=sampler&end=cull&engine=${engine}`, dpr, errors)
  try {
    await liftSampler(page, name)
    const counts = await presentationCounts(page)
    const removal = await removeAfterDraw(page, name)
    await settle(page, 30)
    const culled = await page.evaluate(() => ({
      draws: window.removalSitesProof.stats().renderCount,
      samplerLeft: document.getElementById('sampler').getBoundingClientRect().left,
      canvasRight: document.getElementById('sampler').parentElement.querySelector(':scope > canvas').getBoundingClientRect().right,
      pageHeld: window.removalSitesProof.pageHeld('sampled'),
    }))
    assert.ok(culled.samplerLeft > culled.canvasRight && culled.draws > removal.drawsBefore,
      `${name}: no frame drew with the sampler past the canvas (left ${culled.samplerLeft}, canvas right ${culled.canvasRight}, draws ${removal.drawsBefore} -> ${culled.draws}), so the case tests nothing`)
    assert.ok(culled.pageHeld, `${name}: Sampled's page came back while its sampler was off the canvas, still lifted`)
    await waitForCanvasFrameAfter(page, readStats(page), `${name} back`, () => page.evaluate(() => window.removalSitesProof.uncull()))
    await waitForCanvasCondition(page, readStats(page), `${name} back work`, () => window.removalSitesProof.stats().workClaims === 0)
    const back = await cardShown(page, 'sampler')
    assert.ok(back.shown, `${name}: the sampler's place reads ${back.rgb} once back on the canvas, not Sampled's card`)
    assert.deepEqual(await presentationCounts(page), counts, `${name}: a Surface reported a presentation change while the sampler was off the canvas and back`)
    assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
    return { draws: culled.draws - removal.drawsBefore }
  } finally {
    await page.close()
  }
}

async function liftSampler(page, name) {
  await waitForCanvasFrameAfter(page, readStats(page), `${name} lift`, () => page.evaluate(() => window.removalSitesProof.lift()),
    () => window.removalSitesProof.presentations.sampled.at(-1) === 'scene' && window.removalSitesProof.presentations.sampler.at(-1) === 'scene')
  await waitForCanvasCondition(page, readStats(page), `${name} lift work`, () => window.removalSitesProof.stats().workClaims === 0)
  const lifted = await cardShown(page, 'sampler')
  assert.ok(lifted.shown, `${name}: the sampler's place reads ${lifted.rgb}, not Sampled's card, so the case tests nothing`)
  assert.ok(await page.evaluate(() => window.removalSitesProof.pageHeld('sampled')), `${name}: Sampled's page was not held while the sampler showed it, so the case tests nothing`)
}

const presentationCounts = (page) => page.evaluate(() => ({
  sampled: window.removalSitesProof.presentations.sampled.length,
  sampler: window.removalSitesProof.presentations.sampler.length,
}))

/**
 * Sampled draws nothing itself; Sampler's material samples its texture and so
 * presents it. When Sampler unmounts, stops sampling or lands while Sampled
 * stays lifted, no draw shows Sampled, so its page must show it again.
 */
async function checkSamplerGone(browser, baseUrl, { end, engine, dpr }) {
  const name = `sampler ${end} ${engine} @${dpr}x`
  const errors = []
  const page = await openFixture(browser, baseUrl, `mode=sampler&end=${end}&engine=${engine}`, dpr, errors)
  try {
    await liftSampler(page, name)
    const removal = await removeAfterDraw(page, name)
    await settle(page, 30)
    const later = await page.evaluate(() => ({
      pageHeld: window.removalSitesProof.pageHeld('sampled'),
      contentInSlot: window.removalSitesProof.contentInSlot('sampled', 'sampled-card'),
      presentation: window.removalSitesProof.presentations.sampled.at(-1),
      returnedAt: window.removalSitesProof.presentedAt.sampled.at(-1),
      samplerPageAt: window.removalSitesProof.presentations.sampler.at(-1) === 'page' ? window.removalSitesProof.presentedAt.sampler.at(-1) : null,
      lastSampledDraw: window.removalSitesProof.lastSampledDraw(),
      drawsAfterLanding: window.removalSitesProof.drawsAfterLanding(),
    }))
    const card = await cardShown(page, 'sampled')
    if (end === 'unmount') {
      assert.equal(removal.pageHeld, false, `${name}: Sampled's page stayed held as the task that removed its sampler ended, so the paint showed it nowhere`)
      assert.ok(removal.contentInSlot, `${name}: Sampled's page slot did not hold its content as the task that removed its sampler ended`)
    }
    assert.equal(later.pageHeld, false, `${name}: Sampled's page was still held 30 frames after its sampler went`)
    assert.ok(later.contentInSlot, `${name}: Sampled's page slot did not hold its content 30 frames after its sampler went`)
    assert.ok(card.shown, `${name}: Sampled's card reads ${card.rgb} 30 frames after its sampler went, so neither the page nor the canvas shows it`)
    assert.equal(later.presentation, 'page', `${name}: Sampled reported ${later.presentation}, not page, once its page showed it again`)
    assert.ok(later.lastSampledDraw !== null && later.lastSampledDraw >= removal.drawsBefore, `${name}: no draw sampled Sampled up to the removal (last ${later.lastSampledDraw}, removal after draw ${removal.drawsBefore}), so the case tests nothing`)
    assert.equal(later.returnedAt, later.lastSampledDraw + 1, `${name}: Sampled reported page at draw ${later.returnedAt}, not at the first draw after the last one that sampled it (${later.lastSampledDraw})`)
    if (end === 'land') {
      assert.equal(later.returnedAt, later.samplerPageAt, `${name}: Sampled reported page at draw ${later.returnedAt}, not at the draw where its sampler reached the page (${later.samplerPageAt})`)
      assert.equal(later.drawsAfterLanding, 0, `${name}: the canvas drew again before the paint after Sampler landed (${later.drawsAfterLanding} draws), though the landing's own draw had dropped it`)
    }
    await waitForCanvasFrameAfter(page, readStats(page), `${name} back`, () => page.evaluate(() => window.removalSitesProof.restore()),
      () => window.removalSitesProof.pageHeld('sampled') && window.removalSitesProof.presentations.sampled.at(-1) === 'scene')
    await waitForCanvasCondition(page, readStats(page), `${name} back work`, () => window.removalSitesProof.stats().workClaims === 0)
    const back = await cardShown(page, 'sampler')
    assert.ok(back.shown, `${name}: the sampler's place reads ${back.rgb} once it samples Sampled again, not Sampled's card`)
    assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
    return { removal, samplerPageAfter: later.samplerPageAt === null ? null : later.samplerPageAt - removal.drawsBefore, card: card.rgb }
  } finally {
    await page.close()
  }
}

/**
 * A lifted Surface and the last member of a waiting reveal leave in one
 * commit after a frame's draw. The canvas's draw for the removal runs before
 * the section's release, so the section must open at the next draw, and no
 * paint may show it open with nothing drawn for it.
 */
async function checkRevealRelease(browser, baseUrl, { engine, dpr }) {
  const name = `reveal release ${engine} @${dpr}x`
  const errors = []
  const page = await openFixture(browser, baseUrl, `mode=reveal&engine=${engine}`, dpr, errors)
  try {
    await waitForCanvasFrameAfter(page, readStats(page), `${name} lift`, () => page.evaluate(() => window.removalSitesProof.lift()),
      () => window.removalSitesProof.presentations.leaving.at(-1) === 'scene')
    await waitForCanvasCondition(page, readStats(page), `${name} lift work`, () => window.removalSitesProof.stats().workClaims === 0)
    const removal = await page.evaluate((waitMs) => {
      window.removalSitesProof.mountReveal()
      const removed = window.removalSitesProof.removeAfterDraw()
      window.dispatchEvent(new Event('resize'))
      return Promise.race([removed, new Promise((resolve) => setTimeout(() => resolve(null), waitMs))])
    }, FRAME_WAIT_MS)
    assert.ok(removal, `${name}: the canvas drew no frame within ${FRAME_WAIT_MS} ms of the resize, so nothing was removed`)
    const memberPresented = await page.evaluate(() => window.removalSitesProof.presentations.member.includes('scene'))
    assert.ok(removal.memberMountedBefore && removal.revealMaskedBefore && !memberPresented, `${name}: the reveal's member was not mounted and waited on just before the removal, so the case tests nothing`)
    await settle(page, 30)
    const openedAt = await page.evaluate(() => window.removalSitesProof.revealOpenedAt())
    assert.ok(removal.drawsBeforePaint > removal.drawsBefore, `${name}: the canvas did not draw before the paint after the removal (draws ${removal.drawsBefore} -> ${removal.drawsBeforePaint})`)
    assert.ok(openedAt !== null, `${name}: the reveal section never opened after its last member left`)
    assert.equal(removal.revealOpen, false, `${name}: the section was open as the removal's task ended, so its draw before the paint did not run masked`)
    assert.equal(openedAt, removal.drawsBeforePaint + 1, `${name}: the section opened at draw ${openedAt}, not at the first draw after the removal's draw ${removal.drawsBeforePaint}`)
    assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
    return { removal, openedAt }
  } finally {
    await page.close()
  }
}

/**
 * A lifted Surface whose canvasId moves it to another canvas, or to a canvas
 * id that no canvas has, gives its page slot back holding its content: in the
 * move's task, before the paint, and in each frame until the new canvas lifts
 * it. A slot that shows without its content shows the Surface nowhere.
 */
async function moveKeepsContent(browser, baseUrl, target, engine) {
  const label = `move content to ${target} ${engine}`
  const errors = []
  const page = await openLifted(browser, baseUrl, engine === 'native' ? '?move' : '?move&engine=snapdom', errors, undefined, engine === 'native')
  try {
    const before = await page.evaluate(() => window.canvasMoveProof.slotState())
    assert.ok(!before.slotShown, `${label}: the page slot showed while the scene held the Surface, so the case tests nothing`)
    const frames = await page.evaluate((id) => new Promise((resolve) => {
      const presented = () => ({ presentation: window.canvasMoveProof.presentation })
      const moved = { ...window.canvasMoveProof.moveNow(id), ...presented() }
      const seen = [moved]
      const step = () => {
        seen.push({ ...window.canvasMoveProof.slotState(), ...presented() })
        if (seen.length > 30) resolve(seen)
        else requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    }), target)
    const blank = frames.flatMap((state, frame) => (!(state.slotShown && state.holdsContent) && state.presentation !== 'scene' ? [frame] : []))
    if (target === 'move-b') await page.waitForFunction(() => window.canvasMoveProof.presentation === 'scene', { timeout: 10_000 }).catch(() => {})
    const presentations = await page.evaluate(() => window.canvasMoveProof.presentations)
    assert.deepEqual(blank, [], `${label}: the Surface showed nowhere in frames ${blank} after the move (0 is the move's own task): its page slot was hidden or empty while no canvas presented it`)
    assert.ok(frames[0].slotShown && frames[0].holdsContent, `${label}: the page slot did not show its content in the move's own task, while no canvas drew the Surface`)
    const expected = target === 'move-b' ? ['scene', 'page', 'scene'] : ['scene', 'page']
    assert.deepEqual(presentations.slice(-expected.length), expected, `${label}: the Surface reported ${presentations.join(' -> ')}, not ending ${expected.join(' -> ')}`)
    assert.deepEqual(errors, [], `${label} errors: ${errors.join('; ')}`)
    return { moveTask: frames[0], blankFrames: blank.length }
  } finally {
    await page.close()
  }
}

/** A canvasId move to a canvas that lifts the Surface and to one that does not exist, on both engines, each a case a served fault can name. */
const moveContentCases = ['native', 'snapdom'].flatMap((engine) => ['move-b', 'move-none'].map((target) => ({
  label: `move content to ${target} ${engine}`,
  run: (browser, baseUrl) => moveKeepsContent(browser, baseUrl, target, engine),
})))

/** Each way a lifted Surface's presenter can go while the Surface stays, each a case a served fault can name. */
export const removalSitesCases = [
  ...moveContentCases,
  ...['unmount', 'stop', 'land'].flatMap((end) => ['native', 'snapdom'].flatMap((engine) => [1, 2].map((dpr) => ({
    label: `sampler ${end} ${engine} @${dpr}x`,
    dpr,
    run: (browser, baseUrl) => checkSamplerGone(browser, baseUrl, { end, engine, dpr }),
  })))),
  ...['native', 'snapdom'].map((engine) => ({
    label: `sampler draw-off ${engine} @1x`,
    run: (browser, baseUrl) => checkDrawOff(browser, baseUrl, { engine }),
  })),
  ...['native', 'snapdom'].map((engine) => ({
    label: `sampler draw-on-pending ${engine} @1x`,
    run: (browser, baseUrl) => checkDrawOnPending(browser, baseUrl, { engine }),
  })),
  ...['native', 'snapdom'].map((engine) => ({
    label: `sampler cull ${engine} @1x`,
    run: (browser, baseUrl) => checkSamplerCulled(browser, baseUrl, { engine, dpr: 1 }),
  })),
  ...['native', 'snapdom'].map((engine) => ({
    label: `reveal release ${engine} @1x`,
    run: (browser, baseUrl) => checkRevealRelease(browser, baseUrl, { engine, dpr: 1 }),
  })),
]

export async function checkRemovalSites(browserAt, baseUrl) {
  const outcomes = await runTrackingCases(browserAt, baseUrl, removalSitesCases)
  const failures = outcomes.filter((outcome) => outcome.failure).map((outcome) => outcome.failure)
  assert.deepEqual(failures, [], `Removal site cases failed:\n${failures.join('\n')}`)
  return Object.fromEntries(outcomes.map((outcome) => [outcome.label, outcome.result]))
}
