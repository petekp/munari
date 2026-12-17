// Plume gate character clause — in character mode, every mark typed gets
// its own anchor and its own clock, in typing order, and draws as round puffs.
// Measured 2026-08-31: word mode stamps one clock per word, so the count of
// distinct clocks in the live buffer is what separates the two settings.
// run.mjs passes in its text, selectors, sprite cap and layout check.
import { plumeTuning } from '../../apps/lab/src/scenes/plume/plumeTuning.ts'
import { readCloud, sampleFlight, waitForCloud, waitForReplay } from './cloudProbe.mjs'
import { holdFlights, letGoFlights, whileHeld } from './flightHold.mjs'
import { act, revealControl, setPanelOpen } from './panelDriver.mjs'
import { readTuningState } from './tuningState.mjs'

function requireThat(condition, message) {
  if (!condition) throw new Error(message)
}

// Non-whitespace grapheme clusters: what character mode must produce one
// anchor and one clock for.
const marks = (value) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)]
  .filter((piece) => !/^\s+$/u.test(piece.segment)).length

export async function verifyCharacterRelease(page, context) {
  const { text, inputSelector, clearSelector, restoreSelector, spriteCap, requirePlainLayout } = context
  await revealControl(page, '[data-plume-release-unit]')
  await page.select('[data-plume-release-unit]', 'character')
  await setPanelOpen(page, false)
  await act(page, clearSelector)
  const expected = marks(text)
  // Every mark's flight stays up until its clock is counted and drawn: on
  // CI, typing outlasted the first marks' 7.2 s flights.
  await holdFlights(page)
  let cloud, before, frame, typedMs, rects, anchors
  try {
    await page.click(inputSelector)
    const started = Date.now()
    await page.keyboard.type(text, { delay: 40 })
    typedMs = Date.now() - started
    await page.waitForFunction((value) => document.querySelector('textarea.plume-input')?.value === value,
      undefined, text)
    await waitForCloud(page)
    await page.waitForFunction((expected) =>
      document.querySelectorAll('.plume-capture [data-munari-anchor]').length === expected,
    { timeout: 6000 }, expected)
    await page.waitForFunction((expected) => new Set(window.__plumeLive().releases).size >= expected * 0.5,
      { timeout: 8000 }, expected)
    cloud = await readCloud(page)
    anchors = (await readTuningState(page)).ids.length
    // One getBoundingClientRect per anchor per paint is the cost of the
    // per-character ledger; the number below is what keeps it off the budget.
    rects = await page.evaluate(() => {
      const spans = [...document.querySelectorAll('.plume-capture [data-munari-anchor]')]
      const samples = []
      for (let pass = 0; pass < 5; pass++) {
        const start = performance.now()
        for (const span of spans) span.getBoundingClientRect()
        samples.push(performance.now() - start)
      }
      return { count: spans.length, ms: samples.sort((left, right) => left - right)[2] }
    })
    const spread = cloud.last - cloud.first
    requireThat(anchors === expected && cloud.clocks >= expected * 0.5,
      `character mode did not give every mark its own anchor and clock: ${JSON.stringify({ expected, anchors, cloud })}`)
    requireThat(spread >= (typedMs - plumeTuning.holdMs) / 1000,
      `character clocks did not follow typing order: ${spread.toFixed(2)}s over ${typedMs}ms of typing`)
    await requirePlainLayout(page, 'character release')
    frame = await sampleFlight(page, 2, 'character-flight-2s', true)
    requireThat(frame.visible > 150 && frame.alphaViolations === 0 && frame.sprites.length >= 8 &&
      frame.sprites.every((sprite) => Math.max(sprite.width, sprite.height) <= spriteCap &&
        Math.max(sprite.width, sprite.height) / Math.min(sprite.width, sprite.height) <= 2.5),
    `character-mode sprites failed the puff shape clause: ${JSON.stringify(frame.sprites)}`)
    before = await readCloud(page)
  } finally {
    await letGoFlights(page)
  }
  const replay = await whileHeld(page, async () => {
    await act(page, restoreSelector)
    await waitForReplay(page, before.last, 4000)
    return readCloud(page)
  })
  requireThat(replay.geometry === before.geometry && replay.count === before.count,
    `Restore did not refill the character pool with the same ink: ${JSON.stringify({ before, replay })}`)
  await revealControl(page, '[data-plume-release-unit]')
  await page.select('[data-plume-release-unit]', 'word')
  await setPanelOpen(page, false)
  return { marks: expected, clocks: cloud.clocks, spread: cloud.last - cloud.first, typedMs, rects }
}
