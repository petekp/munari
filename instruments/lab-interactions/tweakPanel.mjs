// The tweak panel part of gate:lab-interactions: the lab's shared tuning
// panel (components/tweakPanel.tsx) keeps its footer buttons still while a
// message or the copy fallback shows, keeps the message for its full time
// once a frame shows it, and keeps its fields out of Chrome's page-wide undo
// history.
//
// The message's 1.5 s once started at the press, so the render Reset caused
// came out of it, and a Reset task that ran past 1.5 s cleared the message
// before the check's first read. Main's CI run 50414639745 failed with that
// symptom on Marble Hand (2026-12-18), and holding the press's task for 1.6 s
// reproduced it 4 of 4 times (m2, Linux Chrome 159). The footer is now read in
// each animation frame inside the page, where a late call from the check
// cannot miss it.
//
// A message such as "Copied" used to add a line under the footer's buttons
// for 1.5 s. With every group open the panel is as tall as the viewport and
// its footer sits at the bottom, so the line lifted Reset and Copy by 26.2 px
// and dropped them again, and a press aimed at Reset landed on empty panel
// (Plume, m2, 1280x640, 2026-12-17). Chrome keeps one undo history per page:
// Undo in a scene's own text field went on past that field's steps and
// reverted the panel's last typed number, and Undo in a panel number undid
// the scene's text (Plume, m2, 2026-12-17). This part types into a textarea it
// adds outside the panel, as a scene's own field. tweakCopyFallback.mjs checks
// the dialog that shows the values when the clipboard refuses Copy.

import { checkCopyFallback } from './tweakCopyFallback.mjs'

// The window the shift was measured in. checkFooterHolds requires the open
// panel to fill it, so the footer sits at the bottom.
const VIEWPORT = { width: 1280, height: 640, deviceScaleFactor: 1 }
const READY_TIMEOUT_MS = 30_000
// Each text goes in as one insertion, so each is one undo step. Typed key by
// key in headless Chrome, each letter was its own step (M4 Max, 2026-12-17).
const UNDO_PRESSES = 3
// Marble Hand's hint fit on one line at its panel's 320 px (m2, 2026-12-17),
// where a message replacing it cannot move the buttons. The footer check
// narrows the panel to this width so the hint wraps, as it can in a narrower
// panel or with wider fonts.
const HINT_WRAP_WIDTH = 200
// MESSAGE_SHOWN_MS in components/tweakPanel.tsx: how long a message stays
// after the first frame that shows it.
const MESSAGE_SHOWN_MS = 1_500
// performance.now() is coarsened by up to 0.1 ms in a page that is not
// cross-origin isolated, as the lab's is not.
const CLOCK_RESOLUTION_MS = 1
// A bound for a slow runner, not a perceptual budget.
const RESET_MESSAGE_TIMEOUT_MS = 10_000
// How long the check holds the task that presses Reset, as a slow Reset
// render does (main's CI run 50414639745, Marble Hand, 2026-12-18). A message
// timed from the press then loses this much of its 1.5 s, half of it, where
// an unheld press cost it one frame: under 10 ms on Plume (m2 Linux
// container, 2026-12-18), too close to the bar to fail every run. A message
// timed from its first frame loses none.
const RESET_TASK_HOLD_MS = 750

/** Undo or redo through Chromium's own editor command, as Cmd+Z or Cmd+Shift+Z sends it. */
async function pressHistory(page, command) {
  const session = await page.createCDPSession()
  for (const type of ['keyDown', 'keyUp']) {
    await session.send('Input.dispatchKeyEvent', { type, key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90,
      modifiers: command === 'redo' ? 12 : 4, commands: type === 'keyDown' ? [command] : [] })
  }
  await session.detach()
}

/**
 * Replaces the field's text through Chromium's Select All command, sent as a
 * key event that carries no text. A key press with the command also typed its
 * "a": "x" typed into the empty outside field became "ax" (m2 and CI, Chrome
 * 158 and 159, 2026-12-17).
 */
async function focusAndType(page, selector, text) {
  await page.$eval(selector, (field) => field.focus())
  const session = await page.createCDPSession()
  const key = { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 }
  await session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key, commands: ['selectAll'] })
  await session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
  await session.detach()
  await page.keyboard.sendCharacter(text)
}

const OUTSIDE = '#tweak-panel-probe-text'

/** Puts an empty textarea outside the panel, as a scene's own field. Removing the last one drops its steps from the page's undo history. */
async function freshOutsideField(page) {
  await page.evaluate((id) => {
    const outside = document.createElement('textarea')
    outside.id = id
    outside.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:2147483647'
    const old = document.getElementById(id)
    if (old) old.replaceWith(outside)
    else document.body.append(outside)
  }, OUTSIDE.slice(1))
}

const readValue = (page, selector) => page.$eval(selector, (field) => field.value)

/**
 * A value other than the field's own, written as the field displays it. A
 * number field rewrites its text to its step's decimals when it loses focus,
 * and once rewritten, an Undo step that reaches it changes nothing visible.
 */
const otherValue = (page, selector) => page.$eval(selector, (input) => {
  if (input.type !== 'number') return input.value.toUpperCase() === '#123456' ? '#654321' : '#123456'
  const decimals = input.step.split('.')[1]?.length ?? 0
  return (input.valueAsNumber === Number(input.min) ? Number(input.max) : Number(input.min)).toFixed(decimals)
})

/** Opens `scene`'s panel and every group in it, and adds the outside textarea. */
async function openPanel(page, port, scene) {
  await page.setViewport(VIEWPORT)
  await page.bringToFront()
  await page.goto(`http://localhost:${port}/?scene=${scene}&framed`, { waitUntil: 'load' })
  await page.waitForSelector('.tweak-panel', { timeout: READY_TIMEOUT_MS })
  await page.evaluate(() => {
    document.querySelector('.tweak-opener:not([hidden])')?.click()
    for (const group of document.querySelectorAll('.tweak-panel .tweak-group')) group.open = true
  })
  await freshOutsideField(page)
  await page.waitForSelector('.tweak-panel input[type="number"]', { visible: true, timeout: READY_TIMEOUT_MS })
  await page.waitForSelector('.tweak-panel-fields:not([disabled])', { timeout: READY_TIMEOUT_MS })
}

/** Presses Reset and requires the footer's buttons to stay put while its message shows and after it clears. */
async function checkFooterHolds(page, scene, hint, problems) {
  const filled = await page.$eval('.tweak-panel', (panel) => panel.getBoundingClientRect().height >= innerHeight - 41)
  if (!filled) {
    problems.push(`${scene}: with every group open the tweak panel is shorter than the viewport, so its footer cannot move`)
    return
  }
  if (hint) {
    const hintLines = await page.evaluate((width) => {
      const panel = document.querySelector('.tweak-panel')
      const status = document.querySelector('.tweak-panel-footer [role="status"]')
      if (!(panel instanceof HTMLElement) || !status?.textContent) return 0
      panel.style.setProperty('--tweak-panel-width', `${width}px`)
      return Math.round(status.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(status).lineHeight))
    }, HINT_WRAP_WIDTH)
    if (!(hintLines >= 2)) {
      problems.push(`${scene}: the tweak panel's hint took ${hintLines} lines at ${HINT_WRAP_WIDTH} px, not 2 or more, so the check cannot see the room kept for a wrapping hint`)
    }
  }
  await page.waitForSelector('.tweak-panel-actions button:first-child:not([disabled])', { timeout: READY_TIMEOUT_MS })
  const read = () => page.evaluate(() => {
    const footer = document.querySelector('.tweak-panel-footer')
    const status = footer?.querySelector('[role="status"]')
    const buttons = [...(footer?.querySelectorAll('.tweak-panel-actions button') ?? [])]
    return { message: status?.textContent ?? null, marked: status?.dataset.probeStatus === 'before',
      tops: buttons.map((button) => button.getBoundingClientRect().top) }
  })
  await page.evaluate(() => {
    const status = document.querySelector('.tweak-panel-footer [role="status"]')
    if (status) status.dataset.probeStatus = 'before'
  })
  const before = await read()
  if (before.tops.length !== 2) {
    problems.push(`${scene}: the tweak panel's footer has ${before.tops.length} buttons, not Reset and Copy`)
    return
  }
  // The footer is read in each animation frame from the press on, however
  // late the check's own calls reach a busy page. The panel starts its timer
  // in a task posted after the frame that first shows the message, so the
  // time this callback reads in that frame is never later than the timer's
  // start, and the clearing mutation never earlier than the timer that clears
  // it. So the shown time has a lower bound that allows nothing for runner
  // speed. A rAF timestamp would not do: it is the frame's scheduled
  // time, which can come before the render Reset causes.
  await page.$eval('.tweak-panel-actions button', (reset, holdMs) => {
    const status = document.querySelector('.tweak-panel-footer [role="status"]')
    const record = { frames: 0, texts: [status?.textContent ?? null], shown: null, clearedAt: null }
    window.__tweakResetMessage = record
    if (status) {
      new MutationObserver((_, observer) => {
        if (record.shown && status.textContent !== 'Defaults restored.') {
          record.clearedAt = performance.now()
          observer.disconnect()
        }
      }).observe(status, { childList: true, characterData: true, subtree: true })
    }
    const sample = () => {
      const message = status?.textContent ?? null
      record.frames += 1
      if (record.texts.at(-1) !== message) record.texts.push(message)
      if (message === 'Defaults restored.') {
        const buttons = document.querySelectorAll('.tweak-panel-footer .tweak-panel-actions button')
        record.shown = { at: performance.now(), marked: status?.dataset.probeStatus === 'before',
          tops: [...buttons].map((button) => button.getBoundingClientRect().top) }
        return
      }
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
    reset.click()
    const heldUntil = performance.now() + holdMs
    while (performance.now() < heldUntil) { /* the slow Reset task */ }
  }, RESET_TASK_HOLD_MS)
  await page.waitForFunction(() => window.__tweakResetMessage.clearedAt !== null, { timeout: RESET_MESSAGE_TIMEOUT_MS })
    .catch(() => {})
  await page.waitForFunction((hint) => (document.querySelector('.tweak-panel-footer [role="status"]')?.textContent ?? null) === hint,
    { timeout: RESET_MESSAGE_TIMEOUT_MS }, before.message).catch(() => {})
  const record = await page.evaluate(() => window.__tweakResetMessage)
  const after = await read()
  if (record.frames === 0) {
    problems.push(`${scene}: no animation frame ran within ${RESET_MESSAGE_TIMEOUT_MS / 1000} s of pressing Reset, so the tweak panel's message was not observed`)
    return
  }
  if (record.shown === null) {
    problems.push(`${scene}: Reset showed ${record.texts.map((text) => JSON.stringify(text)).join(' then ')} in the tweak panel's footer over ${record.frames} frames, never "Defaults restored."`)
  } else if (!before.marked || !record.shown.marked) {
    problems.push(`${scene}: the tweak panel's message appeared in a status line that did not exist before Reset`)
  } else if (record.clearedAt !== null && record.clearedAt - record.shown.at < MESSAGE_SHOWN_MS - CLOCK_RESOLUTION_MS) {
    problems.push(`${scene}: the tweak panel's "Defaults restored." cleared ${Math.round(record.clearedAt - record.shown.at)} ms after the first frame that showed it, not ${MESSAGE_SHOWN_MS} ms or more`)
  } else if (record.clearedAt === null) {
    problems.push(`${scene}: the tweak panel's "Defaults restored." was still showing ${RESET_MESSAGE_TIMEOUT_MS / 1000} s after Reset`)
  }
  const during = record.shown ?? { tops: before.tops }
  const moved = (tops) => tops.some((top, index) => Math.abs(top - before.tops[index]) > 0.5)
  if (moved(during.tops) || moved(after.tops)) {
    problems.push(`${scene}: the tweak panel's Reset and Copy moved from ${before.tops.join(', ')} to ${during.tops.join(', ')} while its message showed and ${after.tops.join(', ')} after`)
  }
}

/** Requires Undo in an outside field to leave panel fields alone, and Undo in a panel field to act on that field only. */
async function checkUndoStaysInField(page, scene, field, problems) {
  const label = await page.$eval(field, (input) => input.getAttribute('aria-label'))
  const selector = `.tweak-panel input[aria-label="${label}"]`
  const panelValue = await readValue(page, selector)
  await freshOutsideField(page)

  await focusAndType(page, OUTSIDE, 'a')
  const typed = await otherValue(page, selector)
  await focusAndType(page, selector, typed)
  await page.$eval(OUTSIDE, (textarea) => textarea.focus())
  const tuned = await readValue(page, selector)
  if (tuned === panelValue) {
    problems.push(`${scene}: typing ${typed} into ${label} left it at ${panelValue}`)
    return
  }
  await pressHistory(page, 'undo')
  const firstUndo = await readValue(page, OUTSIDE)
  if (firstUndo !== '') problems.push(`${scene}: the first Undo in a field outside the tweak panel left its typed "a" as ${JSON.stringify(firstUndo)}`)
  for (let press = 1; press < UNDO_PRESSES; press++) await pressHistory(page, 'undo')
  const afterOutsideUndo = await readValue(page, selector)
  if (afterOutsideUndo !== tuned) {
    problems.push(`${scene}: Undo in a field outside the tweak panel set ${label} from ${tuned} back to ${afterOutsideUndo}`)
  }

  await focusAndType(page, OUTSIDE, 'x')
  const historyInField = async (command, kept) => {
    await page.$eval(selector, (input) => input.focus())
    for (let press = 0; press < UNDO_PRESSES; press++) await pressHistory(page, command)
    const outsideText = await readValue(page, OUTSIDE)
    if (outsideText !== kept) {
      problems.push(`${scene}: ${command === 'undo' ? 'Undo' : 'Redo'} in ${label} changed the text of a field outside the tweak panel from ${JSON.stringify(kept)} to ${JSON.stringify(outsideText)}`)
    }
    await page.$eval(OUTSIDE, (textarea) => textarea.focus())
    await pressHistory(page, command)
    const own = await readValue(page, OUTSIDE)
    const expected = command === 'undo' ? '' : 'x'
    if (own !== expected) {
      problems.push(`${scene}: after ${command === 'undo' ? 'Undo' : 'Redo'} was refused in ${label}, the same key in the outside field left ${JSON.stringify(own)}, not ${JSON.stringify(expected)}`)
    }
  }
  await historyInField('undo', 'x')
  await historyInField('redo', '')

  await focusAndType(page, selector, panelValue)
  await pressHistory(page, 'undo')
  const ownUndo = await readValue(page, selector)
  if (ownUndo !== tuned) {
    problems.push(`${scene}: Undo in ${label} after typing ${panelValue} left ${JSON.stringify(ownUndo)}, not its own earlier ${tuned}`)
  }
  await page.$eval(OUTSIDE, (textarea) => textarea.focus())
}

/** Requires Undo pressed while a panel slider has focus to undo the page's last text edit, as it does from any other control. */
async function checkUndoFromSlider(page, scene, problems) {
  await freshOutsideField(page)
  await focusAndType(page, OUTSIDE, 'q')
  await page.$eval('.tweak-panel input[type="range"]', (slider) => slider.focus())
  await pressHistory(page, 'undo')
  const text = await readValue(page, OUTSIDE)
  if (text !== '') problems.push(`${scene}: Undo with a tweak panel slider focused left the outside field's typed "q" as ${JSON.stringify(text)}`)
}

/**
 * Requires a panel field focused before another tab comes to the front to
 * keep focus once the page is back, and a field left that way to leave the
 * page's undo history once focus comes back to another field.
 */
async function checkWindowBlurKeepsField(browser, page, scene, field, problems) {
  const label = await page.$eval(field, (input) => input.getAttribute('aria-label'))
  await freshOutsideField(page)
  const awayFromPage = async (whileAway) => {
    const other = await browser.newPage()
    await other.bringToFront()
    const pageHadFocus = await page.evaluate(() => document.hasFocus())
    await whileAway()
    await page.bringToFront()
    await other.close()
    if (pageHadFocus) problems.push(`${scene}: the page kept focus with another tab in front, so the window-blur check observed nothing`)
    return !pageHadFocus
  }

  await page.$eval(field, (input) => { input.focus(); input.dataset.probeKept = 'yes' })
  if (!await awayFromPage(async () => {})) return
  const kept = await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.dataset.probeKept === 'yes')
  if (!kept) problems.push(`${scene}: ${label}, focused before another tab came to the front, was replaced, so focus did not come back to it`)

  const untuned = await readValue(page, field)
  const typed = await otherValue(page, field)
  await focusAndType(page, field, typed)
  const tuned = await readValue(page, field)
  if (tuned === untuned) {
    problems.push(`${scene}: typing ${typed} into ${label} after another tab came to the front left it at ${untuned}`)
    return
  }
  if (!await awayFromPage(() => page.$eval(OUTSIDE, (textarea) => textarea.focus()))) return
  await focusAndType(page, OUTSIDE, 'w')
  for (let press = 0; press < UNDO_PRESSES; press++) await pressHistory(page, 'undo')
  const outsideText = await readValue(page, OUTSIDE)
  if (outsideText !== '') problems.push(`${scene}: Undo in a field outside the tweak panel after another tab came to the front left its typed "w" as ${JSON.stringify(outsideText)}`)
  const afterUndo = await readValue(page, field)
  if (afterUndo !== tuned) {
    problems.push(`${scene}: after the page lost focus with a tweak panel field focused, Undo in a field outside the panel set ${label} from ${tuned} back to ${afterUndo}`)
  }
}

/**
 * Runs the tweak panel checks on each of `scenes`, returning the problems
 * found. Each entry names a scene, whether its panel fields get the Undo
 * checks, and whether its footer shows a hint; every scene gets the copy
 * fallback and footer checks.
 */
export async function walkTweakPanel({ browser, port, scenes }) {
  const problems = []
  for (const { scene, undo, hint } of scenes) {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    try {
      await openPanel(page, port, scene)
      if (undo) {
        await checkUndoStaysInField(page, scene, '.tweak-panel input[type="number"]', problems)
        await checkUndoFromSlider(page, scene, problems)
        await checkWindowBlurKeepsField(browser, page, scene, '.tweak-panel input[type="number"]', problems)
        if (await page.$('.tweak-panel .tweak-hex')) {
          await checkUndoStaysInField(page, scene, '.tweak-panel .tweak-hex', problems)
          await checkWindowBlurKeepsField(browser, page, scene, '.tweak-panel .tweak-hex', problems)
        } else {
          problems.push(`${scene}: the tweak panel has no hex color field, so its Undo and window-blur checks did not run`)
        }
      }
      await checkCopyFallback(page, scene, problems, READY_TIMEOUT_MS)
      await checkFooterHolds(page, scene, hint, problems)
    } catch (error) {
      problems.push(`${scene}: the tweak panel check stopped: ${error.message}`)
    } finally {
      problems.push(...errors.map((error) => `${scene}: page error: ${error}`))
      await page.close()
    }
  }
  return problems
}
