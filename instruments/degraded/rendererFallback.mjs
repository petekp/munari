import assert from 'node:assert/strict'
import { waitForFlightBoardAtRest } from '../flightBoard.mjs'

async function turnPlannerPages(page, centre) {
  const tasks = '.tp-layer[data-top="true"] .tp-task'
  const blank = await page.$$eval(tasks, fields => fields.findIndex(field => field.value === ''))
  assert.ok(blank >= 0, 'Monday has no blank task field')
  const point = await centre(tasks, blank)
  assert.ok(point, 'The blank task field has no click target')
  const task = 'Carry this task'
  await page.mouse.click(point.x, point.y)
  await page.keyboard.type(task)
  assert.equal(await page.$$eval(tasks, (fields, index) => fields[index].value, blank), task)

  const button = '.tp-tear'
  await page.focus(button)
  await page.keyboard.press('Enter')
  for (const day of ['Tuesday', 'Wednesday']) {
    if (day === 'Wednesday') await page.click(button)
    await page.waitForFunction(name => {
      const button = document.querySelector('.tp-tear')
      const statement = document.querySelector('.tp-statement')
      return button?.textContent.trim() === `Tear off ${name}` && !button.disabled && statement?.textContent.startsWith(`${name} ·`)
    }, { timeout: 4_000 }, day)
    const values = await page.$$eval(tasks, fields => fields.map(field => field.value))
    assert.ok(values.includes(task), `The task was lost on ${day}`)
  }
}

async function deleteFlightCards(page) {
  const first = '.l14-card[data-card="c1"]'
  const second = '.l14-card[data-card="c2"]'
  await waitForFlightBoardAtRest(page)
  await page.click(`${first} .l14-del`)
  await page.waitForSelector(first, { hidden: true, timeout: 4_000 })
  await waitForFlightBoardAtRest(page)
  await page.focus(`${second} .l14-del`)
  await page.keyboard.press('Enter')
  await page.waitForSelector(second, { hidden: true, timeout: 4_000 })
}

async function minimizeAndRestoreWindow(page) {
  const minimize = '.gen-sheet[data-front="true"] [data-role="minimize"]'
  const win = await page.$eval(minimize, lamp => lamp.closest('[data-win]').dataset.win)
  const tile = `.gen-tile[data-win="${win}"]`
  await page.click(minimize)
  await page.waitForSelector(`${tile}[data-filled="true"]`, { timeout: 4_000 })
  await page.click(tile)
  await page.waitForSelector(`${tile}[data-filled="false"]`, { timeout: 4_000 })
  await page.waitForSelector(`.gen-slot[data-win="${win}"]:not([data-away]) .gen-sheet`, { visible: true, timeout: 4_000 })
}

const slider = '.knb-page-degraded [role="slider"]'

async function adjustNativeSlider(page) {
  const { key, expected } = await page.$eval(slider, dial => {
    const min = dial.getAttribute('aria-valuemin')
    const atMin = dial.getAttribute('aria-valuenow') === min
    return { key: atMin ? 'End' : 'Home', expected: atMin ? dial.getAttribute('aria-valuemax') : min }
  })
  await page.focus(slider)
  await page.keyboard.press(key)
  await page.waitForFunction((selector, value) =>
    document.querySelector(selector)?.getAttribute('aria-valuenow') === value,
  { timeout: 4_000 }, slider, expected)
}

export async function checkRendererFallback({ go, currentPage, centre, settle, note }) {
  const cases = [
    ['tear-planner', '.tp-tear', 'turn the page and carry a task', turnPlannerPages],
    ['flight', '.l14-del', 'delete cards by click and keyboard', deleteFlightCards],
    ['genie', '.gen-sheet[data-front="true"] [data-role="minimize"]', 'minimize and restore a window', minimizeAndRestoreWindow],
    ['knobs', slider, 'adjust the native slider', adjustNativeSlider],
  ]
  for (const [scene, ready, action, check] of cases) {
    try {
      await go(scene, ready)
      await check(currentPage(), centre)
    } catch (error) {
      note(`${scene}: could not ${action} — ${String(error)}`)
    }
    await settle(scene)
  }
}
