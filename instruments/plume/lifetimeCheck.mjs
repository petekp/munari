// Plume gate lifetime clause — the shortest timings run a full lifetime to an
// emptied, stopped page, and a replay after the emptying draws the text the
// page cleared.
//
// A tuning change, an effect switch and Reset replay the cleared text, split
// under the tuning of the moment; Clear discards it, a blank field keeps it,
// and a selection holds the emptying. Ownership: run.mjs owns the page and the
// default-tuning and layout checks it passes in; this module owns the clause.
import { defaultPlumeEffects } from '../../apps/lab/src/scenes/plume/plumeTuning.ts'
import { readTuningState } from './tuningState.mjs'
import { requireStoppedCloud, sampleFlight, waitForCloud } from './cloudProbe.mjs'
import { whileHeld } from './flightHold.mjs'
import { requireNativeText } from './nativeField.mjs'
import { act, revealControl, setNumber } from './panelDriver.mjs'
import { clearSelector, enterText, inputSelector, requireThat, restoreSelector, waitForEmptied, watchEmptied } from './session.mjs'

async function requireExpiredCloud(page, duration, name) {
  await waitForEmptied(page)
  const frame = await sampleFlight(page, duration, name)
  requireThat(frame.visible === 0 && frame.alphaViolations === 0,
    `${name}: particles survived the timeline: ${JSON.stringify(frame)}`)
  await requireStoppedCloud(page, name)
}

// The shortest flight's lifetime, with room for the pool to retire it.
const SHORT_LIFETIME_MS = 100 + 600 + 1800 + 1500

// At the shortest timings the page empties 0.7 s after a press, so each
// step runs under a hold and starts the emptying watch before letting go.
function heldThenWatched(page, work) {
  return whileHeld(page, async () => {
    const result = await work()
    await watchEmptied(page)
    return result
  })
}

export async function verifyShortTimingAndReset(page, context) {
  const { text, requireTuningDefaults, requirePlainLayout } = context
  const timingIds = (await readTuningState(page)).ids
  const timing = await whileHeld(page, async () => {
    for (const [key, value] of [['holdMs', 100], ['durationMs', 600], ['staggerMs', 1800]]) {
      await setNumber(page, key, value)
    }
    return readTuningState(page)
  })
  requireThat(timing.duration === 0.6 && timing.stagger === 1.8 && timing.ids.join('|') === timingIds.join('|'),
    `timing changes lost word identity or stored units: ${JSON.stringify(timing)}`)
  await heldThenWatched(page, () => act(page, restoreSelector))
  await requireExpiredCloud(page, 0.6, 'minimum-lifetime')
  await whileHeld(page, async () => {
    await act(page, clearSelector)
    await act(page, restoreSelector)
    await requireNativeText(page, '', false)
  })
  // An emptying while the window has no focus leaves focus where it was.
  // The new field takes focus once the window has it back and nothing on
  // the page has it, but not on a return the window has lost again. A
  // return to a control the visitor chose leaves focus there, then and on
  // later returns.
  const returns = []
  for (const choose of [false, true]) {
    await heldThenWatched(page, async () => {
      await enterText(page, text)
      await page.evaluate(() => { document.hasFocus = () => false })
    })
    await waitForEmptied(page)
    returns.push(await page.evaluate(async (choose) => {
      const fieldFocused = () => Boolean(document.activeElement?.matches('textarea.plume-input'))
      const returned = () => {
        window.dispatchEvent(new FocusEvent('focus'))
        return new Promise((resolve) => setTimeout(resolve, 50))
      }
      const away = fieldFocused()
      await returned()
      const lostAgain = fieldFocused()
      delete document.hasFocus
      const opener = document.querySelector('[data-plume-controls-opener]')
      if (choose) opener.focus()
      await returned()
      const back = choose ? document.activeElement === opener : fieldFocused()
      if (!choose) return { away, lostAgain, back }
      opener.blur()
      await returned()
      return { away, lostAgain, back, later: fieldFocused() }
    }, choose))
  }
  requireThat(returns.every((step) => !step.away), 'the emptying focused the new field while the window had no focus')
  requireThat(returns.every((step) => !step.lostAgain), 'the new field took focus on a return the window had already lost')
  requireThat(returns[0].back, 'the new field did not take focus when the window got it back')
  requireThat(returns[1].back, 'the new field took focus from a control the visitor chose')
  requireThat(!returns[1].later, 'the new field took focus on a return after the visitor chose another control')
  // Blanks typed into the emptied field stay, and keep the text it kept.
  // Enough of them scroll the field, and the replay's new field starts at
  // the top, with the drawn copies.
  await page.click(inputSelector)
  for (let line = 0; line < 40; line++) await page.keyboard.press('Enter')
  requireThat(await page.$eval(inputSelector, (input) => input.scrollTop > 0), 'forty blank lines did not scroll the field')
  await requireNativeText(page, '\n'.repeat(40))
  // After the page empties, a tuning change, an effect switch and Reset
  // replay the text it cleared, split under the tuning of the moment.
  await revealControl(page, '[data-plume-release-unit]')
  // A selection in the field holds the emptying until it closes, read once
  // every word has gone and the pool is empty.
  const words = await whileHeld(page, async () => {
    await page.select('[data-plume-release-unit]', 'word')
    await requireNativeText(page, text, false)
    await page.$eval(inputSelector, (input) => {
      input.focus()
      input.setSelectionRange(0, input.value.length)
    })
    return (await readTuningState(page)).ids.length
  })
  const expectedWords = text.match(/\S+/gu).length
  requireThat(words === expectedWords,
    `a tuning change after the page emptied did not replay its text split by word: ${words}, not ${expectedWords}`)
  await page.waitForFunction(() => window.__plumeCloud().pool.flights.length === 0 &&
    [...document.querySelectorAll('.plume-mirror .plume-word')].every((word) => word.dataset.phase === 'gone'),
  { timeout: SHORT_LIFETIME_MS })
  await requireNativeText(page, text, false)
  await watchEmptied(page)
  await page.$eval(inputSelector, (input) => input.setSelectionRange(input.value.length, input.value.length))
  await waitForEmptied(page, { smoke: false })
  // A letter typed over part of a selection that holds the emptying stays
  // until it has gone too, though every other word has.
  await heldThenWatched(page, async () => {
    await page.click('.plume-effects label:nth-of-type(1)')
    await requireNativeText(page, text, false)
    await page.$eval(inputSelector, (input) => {
      input.focus()
      input.setSelectionRange(0, input.value.length)
    })
  })
  await page.waitForFunction(() => window.__plumeCloud().pool.flights.length === 0 &&
    [...document.querySelectorAll('.plume-mirror .plume-word')].every((word) => word.dataset.phase === 'gone'),
  { timeout: SHORT_LIFETIME_MS })
  await page.$eval(inputSelector, (input) => input.setSelectionRange(0, 1))
  await page.keyboard.type('X')
  const kept = `X${text.slice(1)}`
  requireThat(await page.$eval(inputSelector, (input) => input.value) === kept,
    'the page emptied the field while a letter typed over a selection was still held')
  await waitForEmptied(page)
  await act(page, '[data-plume-reset]')
  await waitForCloud(page)
  await requireTuningDefaults(page)
  await requireNativeText(page, kept, false)
  const resplit = (await readTuningState(page)).ids.length
  requireThat(resplit === timingIds.length, `Reset did not split the text by character again: ${resplit} of ${timingIds.length}`)
  await requirePlainLayout(page, 'reset tuning')
  const restoredEffects = await page.$$eval('[data-plume-effect]', (inputs) => inputs.map((input) => input.checked))
  requireThat(restoredEffects.length === Object.keys(defaultPlumeEffects).length &&
    restoredEffects.every((value, index) => value === Object.values(defaultPlumeEffects)[index]),
    'Reset all did not restore the effect switches')
}
