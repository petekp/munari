// Plume gate panel driver — opens the tuning panel, reveals a control in its
// group, and presses or fills it as a visitor would. run.mjs's clauses share it.

import { PLUME_GROUPS } from '../../apps/lab/src/scenes/plume/plumeTuning.ts'

export const panelSelector = '[data-plume-controls]'
const numberControls = PLUME_GROUPS.flatMap((group) => group.controls)

export async function setPanelOpen(page, open) {
  const visible = await page.$eval(panelSelector, (panel) => !panel.hidden)
  if (visible !== open) {
    await page.click(open ? '[data-plume-controls-opener]' : '[data-plume-controls-close]')
  }
  await page.waitForSelector(panelSelector, open ? { visible: true } : { hidden: true })
}

export async function act(page, selector) {
  await setPanelOpen(page, true)
  // The panel's footer grows a line while a Copy or Reset message shows and
  // drops it 1.5 s later, moving every button; a press measured before the
  // drop lands above its button.
  await page.waitForFunction(() => document.querySelector('.tweak-panel-feedback') === null, { timeout: 3000 })
  await page.click(selector)
  await setPanelOpen(page, false)
}

export async function revealControl(page, selector) {
  await setPanelOpen(page, true)
  const group = await page.$eval(selector, (input) => {
    const details = input.closest('details')
    return details && !details.open
      ? [...document.querySelectorAll('.tweak-group')].indexOf(details) + 1
      : 0
  })
  if (group) await page.click(`.tweak-group:nth-child(${group}) > summary`)
}

export async function replaceField(page, selector, value) {
  await revealControl(page, selector)
  await page.click(selector)
  await page.keyboard.press('KeyA', { commands: ['SelectAll'] })
  await page.keyboard.type(String(value))
  await page.keyboard.press('Tab')
}

export async function setNumber(page, key, value) {
  const control = numberControls.find((control) => control.key === key)
  if (!control) throw new Error(`missing numeric schema for ${key}`)
  const displayed = value * (control.displayScale ?? 1)
  await replaceField(page, `[data-plume-number="${key}"]`, displayed)
  await page.waitForFunction(({ key, displayed }) =>
    Math.abs(document.querySelector(`[data-plume-number="${key}"]`).valueAsNumber - displayed) < 1e-6,
  { timeout: 3000 }, { key, displayed })
}
