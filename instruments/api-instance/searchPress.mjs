// Presses around a filled search field in the scene, on three.js and /gpu.
//
// The mouse first rests on the field's clear button until the live field stands
// under it. A quick press, and a press held for several frames while the mouse
// moves a pixel, must each clear the field. A press on the button beside the
// field, after the same rest, must reach that button once.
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

async function problemOf(page, url, { binding, engine, press }) {
  await page.goto(`${url}?binding=${binding}&engine=${engine}`)
  await page.waitForFunction(() => window.searchPress?.isInScene, { timeout: 30_000 })
  await drawFrames(page, 3)
  const { clearAt, besideAt } = await page.evaluate(() => window.searchPress)
  await page.mouse.move(clearAt.x, clearAt.y)
  const isStanding = await page.waitForFunction(({ x, y }) => document.elementFromPoint(x, y)?.id === 'field', { timeout: 5_000 }, clearAt)
    .then(() => true, () => false)
  if (!isStanding) return 'the live field never stood under the mouse'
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
  for (const binding of ['three', 'gpu']) for (const press of ['quick', 'held', 'beside']) {
    const problem = await problemOf(page, url, { binding, engine, press })
    rows.push({ check: 'search press', binding, engine, press, problem, failed: problem !== null })
  }
  assert.equal(rows.length, 6)
  return rows
}
