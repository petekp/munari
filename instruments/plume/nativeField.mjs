// Plume gate native field — the one textarea that owns the text, read and
// driven the way a person would: caret placement, value and caret checks,
// undo, the faint trace its released letters leave while it has focus, and
// the page emptying it once they have gone.
import { plumeTuning } from '../../apps/lab/src/scenes/plume/plumeTuning.ts'
import { readCloud, waitForReplay } from './cloudProbe.mjs'
import { whileHeld } from './flightHold.mjs'
import { act } from './panelDriver.mjs'
import { enterText, inputSelector, requireThat, restoreSelector, text, waitForEmptied, watchEmptied } from './session.mjs'

export async function putCaretAtEnd(page) {
  await page.click(inputSelector)
  const modifier = await page.evaluate(() => navigator.platform.includes('Mac') ? 'Meta' : 'Control')
  await page.keyboard.down(modifier)
  // Headless macOS does not always translate synthetic Cmd+A through its
  // platform shortcut map. This is Chromium's native editor command, not
  // a selection mutation on the application node.
  await page.keyboard.press('KeyA', { commands: ['SelectAll'] })
  await page.keyboard.up(modifier)
  await page.keyboard.press('ArrowRight')
  requireThat(await page.$eval(inputSelector, (input) => document.activeElement === input &&
    input.selectionStart === input.value.length && input.selectionEnd === input.value.length),
  'native Select All and Arrow Right did not put the caret at the end')
}

export async function requireNativeText(page, value, focused = true) {
  const native = await page.$eval(inputSelector, (input) => ({
    value: input.value,
    start: input.selectionStart,
    end: input.selectionEnd,
    focused: document.activeElement === input,
    count: document.querySelectorAll('textarea.plume-input').length,
    underCanvas: input.closest('canvas') !== null,
  }))
  requireThat(native.value === value && native.count === 1 && !native.underCanvas,
    `the native textarea changed ownership or value: ${JSON.stringify(native)}`)
  if (focused) requireThat(native.focused && native.start === value.length && native.end === value.length,
    `evaporation moved the native caret: ${JSON.stringify(native)}`)
  // The value must hold while the copies settle: copies left off screen
  // draw no smoke, so the page empties, and its new field sits at the top.
  await page.waitForFunction((selector, value) => {
    const input = document.querySelector(selector)
    const shift = `translateY(${-input.scrollTop}px)`
    const flows = [...document.querySelectorAll('.plume-copy__flow')]
    return input.value === value && flows.length > 0 && flows.every((flow) => flow.style.transform === shift)
  }, { timeout: 1000 }, inputSelector, value).catch(async () => {
    const scroll = await page.$eval(inputSelector, (input) => ({ value: input.value, field: input.scrollTop,
      copies: [...document.querySelectorAll('.plume-copy__flow')].map((flow) => flow.style.transform) }))
    throw new Error(`the drawn copies do not follow the field's scroll, or its value changed: ${JSON.stringify(scroll)}`)
  })
  return native
}

function wordOpacities(page) {
  return page.$$eval('.plume-mirror .plume-word', (words) => words.map((word) => Number(getComputedStyle(word).opacity)))
}

// While the field has focus, released letters stay faint where they were,
// so the caret's place among them is readable. When focus leaves, each
// returns to its unfocused rule: Ghost ink's opacity while its smoke is in
// flight, otherwise none. With gone, the check waits for a letter whose
// smoke has ended as well.
export async function waitForTrace(page, { timeout = 3000, gone = false, trace = plumeTuning.traceOpacity } = {}) {
  await page.waitForFunction((trace, gone) => {
    const words = [...document.querySelectorAll('.plume-mirror .plume-word')]
    return (!gone || words.some((word) => word.dataset.phase === 'gone')) && words.length > 0 &&
      words.every((word) => word.dataset.phase !== 'held' &&
        Math.abs(Number(getComputedStyle(word).opacity) - trace) < 0.005 && getComputedStyle(word).filter === 'none')
  }, { timeout }, trace, gone).catch(async () => {
    throw new Error(`focused released letters did not stay faint at ${trace}: ${JSON.stringify(await wordOpacities(page))}`)
  })
}

export async function verifyTraceHides(page) {
  await page.$eval(inputSelector, (input) => input.blur())
  await page.waitForFunction(() => {
    const page = document.querySelector('.plume-page')
    const ghost = page.hasAttribute('data-afterglow') && !page.hasAttribute('data-degraded')
      ? Number(getComputedStyle(page).getPropertyValue('--plume-ghost-opacity')) : 0
    const words = [...document.querySelectorAll('.plume-mirror .plume-word')]
    return words.length > 0 && words.every((word) => word.dataset.phase !== 'held' && Math.abs(
      Number(getComputedStyle(word).opacity) - (word.dataset.phase === 'pluming' ? ghost : 0)) < 0.001)
  }, { timeout: 3000 }).catch(async () => {
    throw new Error(`released letters kept the trace after focus left: ${JSON.stringify(await wordOpacities(page))}`)
  })
}

// Undo or redo through Chromium's own editor command, as Cmd+Z or
// Cmd+Shift+Z sends it.
export async function pressHistory(page, command) {
  const session = await page.createCDPSession()
  for (const type of ['keyDown', 'keyUp']) {
    await session.send('Input.dispatchKeyEvent', { type, key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90,
      modifiers: command === 'redo' ? 12 : 4, commands: type === 'keyDown' ? [command] : [] })
  }
  await session.detach()
}

// The trace holds at the panel's opacity on letters in flight and gone,
// hides when focus leaves, and the page empties once every flight ends.
// The check presses Restore, which releases every letter at once, so the
// page empties as they go, measured 2026-12-16 on the M2. Held flights hold
// the emptying while gone letters are read with focus and without it.
export async function verifyTraceAndEmptying(page, text, trace) {
  const before = await readCloud(page)
  await act(page, restoreSelector)
  await waitForReplay(page, before.last, 15_000)
  await putCaretAtEnd(page)
  await waitForTrace(page, { timeout: plumeTuning.holdMs + 3000, trace })
  await requireNativeText(page, text)
  await verifyTraceHides(page)
  await whileHeld(page, async () => {
    await page.focus(inputSelector)
    await waitForTrace(page, { timeout: plumeTuning.durationMs + 3000, gone: true, trace })
    await verifyTraceHides(page)
    await watchEmptied(page)
  })
  await waitForEmptied(page, { smoke: false })
  await requireNativeText(page, '', false)
}

// Once the page empties the field, the field's own Undo stops there, and
// a field typed in keeps its focus. Redo pressed first leaves the field
// empty. After a letter typed into the emptied field, the field takes Undo,
// Redo and Undo, and no more: a kept history takes a fourth press with no
// visible change. Chrome keeps one undo history per page, and the panel
// replaces a field when focus leaves it, which drops that field's steps, so
// the fourth press reaches no element: not the panel's last-edited number.
export async function verifyEmptyHistory(page) {
  await enterText(page, text)
  await watchEmptied(page)
  await waitForEmptied(page)
  requireThat(await page.$eval(inputSelector, (input) => document.activeElement === input),
    'the new field did not keep focus at an emptying')
  await pressHistory(page, 'redo')
  await requireNativeText(page, '')
  await page.evaluate((selector) => {
    const field = document.querySelector(selector)
    const watch = new AbortController()
    const history = { field: 0, other: 0 }
    window.__plumeHistory = () => {
      watch.abort()
      return history
    }
    document.addEventListener('beforeinput', (event) => {
      if (event.inputType.startsWith('history')) history[event.target === field ? 'field' : 'other']++
    }, { capture: true, signal: watch.signal })
  }, inputSelector)
  await page.keyboard.type('x')
  for (const [command, value] of [['undo', ''], ['redo', 'x'], ['undo', ''], ['undo', '']]) {
    await pressHistory(page, command)
    await requireNativeText(page, value)
  }
  const history = await page.evaluate(() => window.__plumeHistory())
  requireThat(history.field === 3, `Undo reached the field's text from before the page emptied it: ${JSON.stringify(history)}`)
  requireThat(history.other === 0, `Undo past the field's steps reached the tweak panel or another element: ${JSON.stringify(history)}`)
  await enterText(page, text)
  await watchEmptied(page)
  await waitForEmptied(page)
}
