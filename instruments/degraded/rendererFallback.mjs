import assert from 'node:assert/strict'
import { waitForFlightBoardAtRest } from '../flightBoard.mjs'
import { checkSelectionHighlight } from './selectionHighlight.mjs'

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
      return button?.textContent.trim() === `Tear off ${name}` && !button.disabled && button.getAttribute('aria-disabled') !== 'true' && statement?.textContent.startsWith(`${name} ·`)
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

async function checkColdFlightTap({ go, currentPage, centre, settle }, cancel) {
  const heading = '[data-col="queue"] .l14-card[data-card="c1"] h3'
  await go('flight', heading, true)
  const page = currentPage()
  await page.waitForFunction(() => window.testAdapterRequested)
  const point = await centre(heading)
  assert.ok(point, 'The first Flight heading must have a click target')
  if (cancel === 'held') {
    await page.evaluate(() => {
      const now = performance.now.bind(performance)
      const pressedAt = now()
      performance.now = () => pressedAt
      window.restoreTestClock = () => { performance.now = now }
    })
    await page.mouse.move(point.x, point.y)
    await page.mouse.down()
  } else await page.mouse.click(point.x, point.y)
  if (cancel) await page.keyboard.press('Escape')
  assert.equal(await page.evaluate(() => window.__munari.gpuStats('flight').renderCount), 0, 'The tap must precede renderer startup')
  await page.evaluate(() => window.releaseTestAdapter())
  await page.waitForFunction(() => window.__munari.gpuStats('flight').renderCount > 0)
  if (cancel === 'held') {
    await page.mouse.up()
    await page.evaluate(() => window.restoreTestClock())
  }

  if (cancel) {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await page.evaluate(() => Boolean(window.__flight)), false, 'Escape must cancel the pre-start tap')
    const note = '.l14-card[data-card="c1"] .l14-note'
    await page.click(note)
    await page.$eval(note, (input) => input.select())
    await page.keyboard.type('Still on the board')
    assert.equal(await page.$eval(note, input => input.value), 'Still on the board')
  } else {
    await page.waitForFunction(() => {
      const flight = window.__flight?.flight.current
      const slot = document.querySelector('[data-col="queue"] .l14-slot:first-child')
      return flight?.id === 'c1' && flight.mode === 'float' && slot?.dataset.away === 'true'
    })
    await page.mouse.move(point.x, point.y)
    await page.mouse.down()
    await page.waitForFunction(() => {
      const flight = window.__flight?.flight.current
      return flight?.id === 'c1' && flight.mode === 'held'
    })
    await page.mouse.up()
  }
  await settle('flight')
}

/**
 * With capture available and the renderer refused, a /gpu scene with the lab's
 * chrome shows the notice that its effect cannot draw, naming the refusal its
 * Surfaces report (decisions.md #130). The refusal here is WebGPU's adapter.
 */
export const BROWSER_REFUSAL_SCENES = [['selection', '.sel-prose'], ['tear-planner', '.tp-tear']]

export async function checkBrowserRefusalNotice({ go, currentPage, settle, note }) {
  for (const [scene, ready] of BROWSER_REFUSAL_SCENES) {
    await go(scene, ready, false, true, { chrome: true })
    const shown = await currentPage()
      .waitForFunction(() => {
        const notice = document.querySelector('.trial-notice[data-refusal]')
        const summary = notice?.querySelector('summary')
        if (!notice || !summary || summary.getBoundingClientRect().height === 0) return false
        return { refusal: notice.getAttribute('data-refusal'), summary: summary.textContent.trim() }
      }, { timeout: 5_000 })
      .then((handle) => handle.jsonValue(), (error) => {
        if (error.name !== 'TimeoutError') throw error
        return null
      })
    if (shown?.refusal !== 'adapter-unavailable' || !shown.summary) {
      note(`${scene}: the notice did not name the browser's refusal; it showed ${shown ? JSON.stringify(shown) : 'nothing'}`)
    }
    await settle(scene)
  }
}

export async function checkRendererFallback({ go, currentPage, centre, settle, note }) {
  const cases = [
    ['tear-planner', '.tp-tear', 'turn the page and carry a task', turnPlannerPages],
    ['flight', '.l14-del', 'delete cards by click and keyboard', deleteFlightCards],
    ['genie', '.gen-sheet[data-front="true"] [data-role="minimize"]', 'minimize and restore a window', minimizeAndRestoreWindow],
    ['knobs', slider, 'adjust the native slider', adjustNativeSlider],
    ['selection', '.sel-prose', 'see a selection highlighted', checkSelectionHighlight],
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
  const context = { go, currentPage, centre, settle }
  await checkColdFlightTap(context)
  await checkColdFlightTap(context, 'released')
  await checkColdFlightTap(context, 'held')
}
