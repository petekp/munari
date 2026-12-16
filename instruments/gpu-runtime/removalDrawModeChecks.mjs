// Removal draw-mode checks — a /gpu Surface whose drawInScene changes while it
// stays lifted, on the sampler page of `removalSitesFixture.tsx`
// (decisions.md #95). `removalSitesCheck.mjs` lists the cases.

import assert from 'node:assert/strict'
import { waitForCanvasCondition, waitForCanvasFrameAfter } from '../gpuSettle.mjs'
import { cardShown, openFixture, readStats, removeAfterDraw, settle } from './removalSitesPage.mjs'

/**
 * Sampled draws itself, lifted, with no sampler, and turns `drawInScene` off.
 * Nothing draws it any more, so its page shows it again. The canvas draws
 * before the change's paint, and that draw both shows the page and drops
 * Sampled's draw, so the paint shows Sampled once.
 */
export async function checkDrawOff(browser, baseUrl, { engine }) {
  const name = `sampler draw-off ${engine} @1x`
  const errors = []
  const page = await openFixture(browser, baseUrl, `mode=sampler&end=draw-off&engine=${engine}`, 1, errors)
  try {
    await waitForCanvasFrameAfter(page, readStats(page), `${name} lift`, () => page.evaluate(() => window.removalSitesProof.lift()),
      () => window.removalSitesProof.presentations.sampled.at(-1) === 'scene')
    await waitForCanvasCondition(page, readStats(page), `${name} lift work`, () => window.removalSitesProof.stats().workClaims === 0)
    assert.ok(await page.evaluate(() => window.removalSitesProof.pageHeld('sampled')), `${name}: Sampled's page was not held while its own draw showed it, so the case tests nothing`)
    const lifted = await cardShown(page, 'sampled')
    assert.ok(lifted.shown, `${name}: Sampled's place reads ${lifted.rgb}, not its card, so the case tests nothing`)
    const removal = await removeAfterDraw(page, name)
    await settle(page, 30)
    const later = await page.evaluate(() => ({
      pageHeld: window.removalSitesProof.pageHeld('sampled'),
      presentations: window.removalSitesProof.presentations.sampled,
    }))
    const card = await cardShown(page, 'sampled')
    assert.equal(later.pageHeld, false, `${name}: Sampled's page was still held after the change settled`)
    assert.equal(removal.drawsBeforePaint, removal.drawsBefore + 1, `${name}: the canvas did not draw between the drawInScene change and its paint (draws ${removal.drawsBefore} -> ${removal.drawsBeforePaint}), so that paint showed Sampled's page late or beside the old mode's draw`)
    assert.equal(removal.pageHeld, false, `${name}: Sampled's page stayed held after the draw that dropped Sampled's own draw, before the change's paint`)
    assert.ok(removal.contentInSlot, `${name}: Sampled's page slot did not hold its content before the change's paint`)
    assert.ok(card.shown, `${name}: Sampled's card reads ${card.rgb} after the change settled, so neither the page nor the canvas shows it`)
    assert.deepEqual(later.presentations.slice(-2), ['scene', 'page'], `${name}: Sampled reported ${later.presentations.join(' -> ')}, not ending scene -> page`)
    assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
    return { removal, card: card.rgb }
  } finally {
    await page.close()
  }
}

/**
 * Sampled draws itself, lifted, turns `drawInScene` off, and turns it on again
 * with a material whose texture has nothing to show. The warm-up belongs to the
 * new material: the page stays shown while the draw binds a placeholder, and is
 * released once the texture shows.
 */
export async function checkDrawOnPending(browser, baseUrl, { engine }) {
  const name = `sampler draw-on-pending ${engine} @1x`
  const errors = []
  const page = await openFixture(browser, baseUrl, `mode=sampler&end=draw-on-pending&engine=${engine}`, 1, errors)
  try {
    await waitForCanvasFrameAfter(page, readStats(page), `${name} lift`, () => page.evaluate(() => window.removalSitesProof.lift()),
      () => window.removalSitesProof.presentations.sampled.at(-1) === 'scene')
    await waitForCanvasCondition(page, readStats(page), `${name} lift work`, () => window.removalSitesProof.stats().workClaims === 0)
    assert.ok(await page.evaluate(() => window.removalSitesProof.pageHeld('sampled')), `${name}: Sampled's page was not held while its own draw showed it, so the case tests nothing`)
    await waitForCanvasFrameAfter(page, readStats(page), `${name} draw off`, () => page.evaluate(() => window.removalSitesProof.drawOff()))
    await waitForCanvasCondition(page, readStats(page), `${name} draw off work`, () => window.removalSitesProof.stats().workClaims === 0)
    assert.equal(await page.evaluate(() => window.removalSitesProof.pageHeld('sampled')), false, `${name}: Sampled's page was held while nothing drew it, so the case tests nothing`)
    const removal = await removeAfterDraw(page, name)
    // Two placeholder draws with the page shown show the lift waiting; one with the page released shows the fault.
    await waitForCanvasCondition(page, readStats(page), `${name} placeholder`, (after) => {
      const bound = window.removalSitesProof.placeholderDraws().filter((draw) => draw > after).length
      return bound >= 2 || (bound >= 1 && window.removalSitesProof.pageHeld('sampled'))
    }, { args: [removal.drawsBefore] })
    const pending = await page.evaluate(() => ({
      at: performance.now(),
      placeholderDraws: window.removalSitesProof.placeholderDraws().length,
      pageHeld: window.removalSitesProof.pageHeld('sampled'),
    }))
    // A lift releases the page 500 ms after it starts whatever the draw binds (decisions.md #65).
    assert.ok(pending.at - removal.at < 500, `${name}: the second draw binding a placeholder came ${Math.round(pending.at - removal.at)} ms after the change, past the 500 ms a lift waits, so the case tests nothing`)
    assert.equal(pending.pageHeld, false, `${name}: Sampled's page was released while its draw bound a placeholder for a texture with nothing to show`)
    await waitForCanvasFrameAfter(page, readStats(page), `${name} provide`, () => page.evaluate(() => window.removalSitesProof.provide()),
      () => window.removalSitesProof.presentations.sampled.at(-1) === 'scene')
    await waitForCanvasCondition(page, readStats(page), `${name} provide work`, () => window.removalSitesProof.stats().workClaims === 0)
    assert.ok(await page.evaluate(() => window.removalSitesProof.pageHeld('sampled')), `${name}: Sampled's page was not held once its own draw showed its texture`)
    const card = await cardShown(page, 'sampled')
    assert.ok(card.shown, `${name}: Sampled's card reads ${card.rgb} once its texture showed, so neither the page nor the canvas shows it`)
    assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
    return { removal, placeholderDraws: pending.placeholderDraws, card: card.rgb }
  } finally {
    await page.close()
  }
}
