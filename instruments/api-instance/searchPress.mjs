// Presses on a filled search field and a number field in the scene, on three.js and /gpu.
//
// The mouse goes to the field's clear button in one move and rests there until
// the live field stands under it and is hovered. A quick press, and a press held
// for several frames while the mouse moves a pixel, must each clear the field. A
// press on the button beside the field, after the same rest, must reach that
// button once. Two presses on the number field's up arrow, with no mouse move
// between them, must each add one.
//
// On /gpu each case also runs with `pointerRoute="relay"`, because a flat
// html-in-canvas card otherwise takes the browser's own events.
//
// Limits: no press in the instant the mouse arrives, and no touch.
import assert from 'node:assert/strict'

const HELD_FRAMES = 8
const drawFrames = (page, count) => page.evaluate(count => new Promise(resolve => {
  const step = left => (left === 0 ? resolve() : requestAnimationFrame(() => step(left - 1)))
  step(count)
}), count)

async function pressWith(page, press, { x, y }) {
  await page.mouse.down()
  if (press === 'held') {
    for (let frame = 0; frame < HELD_FRAMES; frame++) {
      await drawFrames(page, 1)
      await page.mouse.move(x + (frame % 2), y)
    }
  }
  await page.mouse.up()
  await drawFrames(page, 3)
}

const standsUnderMouse = (page, id, { x, y }) => page.waitForFunction((id, x, y) => {
  const under = document.elementFromPoint(x, y)
  return under?.id === id && under.matches(':hover')
}, { timeout: 5_000 }, id, x, y)
  .then(() => true, () => false)

async function numberProblem(page, upArrowAt) {
  await page.mouse.move(upArrowAt.x, upArrowAt.y)
  if (!await standsUnderMouse(page, 'number', upArrowAt)) return 'the live number field never stood hovered under the mouse'
  await pressWith(page, 'quick', upArrowAt)
  await pressWith(page, 'quick', upArrowAt)
  const value = await page.evaluate(() => document.getElementById('number').value)
  return value === '7' ? null : `two presses on the up arrow took the number field from 5 to ${value}`
}

async function problemOf(page, url, { binding, route, engine, press }) {
  await page.goto(`${url}?binding=${binding}&route=${route}&engine=${engine}`)
  await page.waitForFunction(() => window.searchPress?.isInScene, { timeout: 30_000 })
  await drawFrames(page, 3)
  const { clearAt, besideAt, upArrowAt } = await page.evaluate(() => window.searchPress)
  if (press === 'number twice') return numberProblem(page, upArrowAt)
  await page.mouse.move(clearAt.x, clearAt.y)
  if (!await standsUnderMouse(page, 'field', clearAt)) return 'the live field never stood hovered under the mouse'
  if (press === 'beside') {
    await page.mouse.move(besideAt.x, besideAt.y)
    await drawFrames(page, 3)
  }
  await pressWith(page, press, clearAt)
  const { value, heard } = await page.evaluate(() => ({ value: document.getElementById('field').value, heard: window.searchPress.heard }))
  if (press === 'beside') {
    const isWholePress = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].every(type => heard.beside.filter(name => name === type).length === 1)
    return isWholePress && value === 'a query' ? null : `the button beside the field heard ${heard.beside.join(' ') || 'nothing'}`
  }
  const isCleared = value === '' && heard.field.filter(type => type === 'search').length === 1
  return isCleared ? null : `the field holds "${value}" and heard ${heard.field.join(' ') || 'nothing'}`
}

export async function checkSearchPress(page, url, engine) {
  const rows = []
  for (const [binding, route] of [['three', 'auto'], ['gpu', 'auto'], ['gpu', 'relay']]) for (const press of ['quick', 'held', 'beside', 'number twice']) {
    const problem = await problemOf(page, url, { binding, route, engine, press })
    rows.push({ check: 'search press', binding, route, engine, press, problem, failed: problem !== null })
  }
  assert.equal(rows.length, 12)
  return rows
}
