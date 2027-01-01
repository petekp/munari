// Plume gate character clause — in character mode, every mark typed gets
// its own span and its own clock, in typing order, and draws as round puffs.
// Typing leaves the sheet of letters alone, so no key asks for a copy.
// Measured 2026-08-31: word mode stamps one clock per word, so the count of
// distinct clocks in the live buffer is what separates the two settings.
// run.mjs passes in its text, selectors, sprite cap and layout check.
import { plumeTuning } from '../../apps/lab/src/scenes/plume/plumeTuning.ts'
import { readCloud, sampleFlight, waitForCloud, waitForReplay } from './cloudProbe.mjs'
import { whileHeld } from './flightHold.mjs'
import { act, revealControl, setPanelOpen } from './panelDriver.mjs'
import { readTuningState } from './tuningState.mjs'
import { requireThat } from './session.mjs'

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
  const { cloud, before, typedMs, rects } = await whileHeld(page, async () => {
    await page.click(inputSelector)
    await page.evaluate(() => {
      const sheet = document.querySelector('.plume-letters')
      if (!sheet) throw new Error('character mode has no sheet of letters')
      let changes = 0
      const observer = new MutationObserver((records) => { changes += records.length })
      observer.observe(sheet.parentElement, { subtree: true, childList: true, characterData: true, attributes: true })
      window.__plumeSheetChanges = () => changes + observer.takeRecords().length
    })
    const started = Date.now()
    await page.keyboard.type(text, { delay: 40 })
    const typedMs = Date.now() - started
    await page.waitForFunction((value) => document.querySelector('textarea.plume-input')?.value === value,
      undefined, text)
    await waitForCloud(page)
    await page.waitForFunction((expected) =>
      document.querySelectorAll('.plume-mirror [data-plume-unit]').length === expected,
    { timeout: 6000 }, expected)
    await page.waitForFunction((expected) => new Set(window.__plumeLive().releases).size >= expected * 0.5,
      { timeout: 8000 }, expected)
    const cloud = await readCloud(page)
    const spans = (await readTuningState(page)).ids.length
    const sheetChanges = await page.evaluate(() => window.__plumeSheetChanges())
    requireThat(sheetChanges === 0, `typing letters the sheet holds changed it ${sheetChanges} times`)
    // One getBoundingClientRect per letter in the sheet is what each copy of it costs.
    const rects = await page.evaluate(() => {
      const spans = [...document.querySelectorAll('.plume-letters [data-munari-anchor]')]
      const samples = []
      for (let pass = 0; pass < 5; pass++) {
        const start = performance.now()
        for (const span of spans) span.getBoundingClientRect()
        samples.push(performance.now() - start)
      }
      return { count: spans.length, ms: samples.sort((left, right) => left - right)[2] }
    })
    const spread = cloud.last - cloud.first
    requireThat(spans === expected && cloud.clocks >= expected * 0.5,
      `character mode did not give every mark its own span and clock: ${JSON.stringify({ expected, spans, cloud })}`)
    requireThat(spread >= (typedMs - plumeTuning.holdMs) / 1000,
      `character clocks did not follow typing order: ${spread.toFixed(2)}s over ${typedMs}ms of typing`)
    await requirePlainLayout(page, 'character release')
    const frame = await sampleFlight(page, 2, 'character-flight-2s', true)
    requireThat(frame.visible > 150 && frame.alphaViolations === 0 && frame.sprites.length >= 8 &&
      frame.sprites.every((sprite) => Math.max(sprite.width, sprite.height) <= spriteCap &&
        Math.max(sprite.width, sprite.height) / Math.min(sprite.width, sprite.height) <= 2.5),
    `character-mode sprites failed the puff shape clause: ${JSON.stringify(frame.sprites)}`)
    const before = await readCloud(page)
    return { cloud, before, typedMs, rects }
  })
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
