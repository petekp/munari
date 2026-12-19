// Tweak panel footer check — the tweak panel part of gate:lab-interactions
// that presses Reset and watches the footer's buttons and message.
//
// The law: Reset and Copy stay still while "Defaults restored." shows and
// after it clears, and the message shows 1.5 s from the first frame that
// shows it. A message such as "Copied" used to add a line under the footer's
// buttons for 1.5 s. With every group open the panel is as tall as the
// viewport and its footer sits at the bottom, so the line lifted Reset and
// Copy by 26.2 px and dropped them again, and a press aimed at Reset landed
// on empty panel (Plume, m2, 1280x640, 2026-12-17). The message's 1.5 s once
// started at the press, so the render Reset caused came out of it, and a
// Reset task that ran past 1.5 s cleared the message before the check's
// first read. Main's CI run 50414639745 failed with that symptom on Marble
// Hand (2026-12-18), and holding the press's task for 1.6 s reproduced it 4
// of 4 times (m2, Linux Chrome 159). The footer is read in each animation
// frame inside the page, where a late call from the check cannot miss it.
//
// Ownership: tweakPanel.mjs opens the panel with every group open and runs
// this check last; components/tweakPanel.tsx owns the footer.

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

/**
 * Presses Reset and requires the footer's buttons to stay put while its
 * message shows and after it clears, and the message to show for its full
 * time from its first frame. `readyTimeoutMs` bounds the wait for Reset.
 */
export async function checkFooterHolds(page, scene, hint, problems, readyTimeoutMs) {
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
  await page.waitForSelector('.tweak-panel-actions button:first-child:not([disabled])', { timeout: readyTimeoutMs })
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
  // The status line is looked up at each read. A panel that adds its message
  // line only while a message shows has none until Reset, so a line found
  // before the press never shows the message (Plume under
  // panel-message-shifts, m2 Linux container, 2026-12-19).
  await page.$eval('.tweak-panel-actions button', (reset, holdMs) => {
    const footer = document.querySelector('.tweak-panel-footer')
    const currentStatus = () => footer?.querySelector('[role="status"]') ?? null
    const record = { frames: 0, texts: [currentStatus()?.textContent ?? null], shown: null, clearedAt: null }
    window.__tweakResetMessage = record
    if (footer) {
      new MutationObserver((_, observer) => {
        if (record.shown && currentStatus()?.textContent !== 'Defaults restored.') {
          record.clearedAt = performance.now()
          observer.disconnect()
        }
      }).observe(footer, { childList: true, characterData: true, subtree: true })
    }
    const sample = () => {
      const status = currentStatus()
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
