// Genie page controls — how a probe finds a window's minimize lamp and dock
// tile, and tells that a flight has landed. The selectors follow the Genie
// scene's markup. Each runner keeps its own flight drive and timing.

import assert from 'node:assert/strict'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function lampPoint(page, win) {
  return page.evaluate((w) => {
    const lamp = document.querySelector(`.gen-slot[data-win="${w}"] .gen-lamp[data-role="minimize"]`)
    if (!lamp) return null
    const r = lamp.getBoundingClientRect()
    const x = r.x + r.width / 2
    const y = r.y + r.height / 2
    return lamp.contains(document.elementFromPoint(x, y)) ? { x, y } : null
  }, win)
}

/** A lamp under another window cannot be pressed; raise its window first. */
export async function pressableLamp(page, win) {
  const point = await lampPoint(page, win)
  if (point) return point
  await page.$eval(`.gen-slot[data-win="${win}"]`, (el) => {
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 9 }))
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 9 }))
  })
  await sleep(1200)
  const raised = await lampPoint(page, win)
  assert.ok(raised, `the minimize lamp of ${win} stays covered after raising it`)
  return raised
}

export async function tilePoint(page, win) {
  return page.$eval(`.gen-tile[data-win="${win}"]`, (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })
}

export const landed = (kind, win) =>
  kind === 'minimize'
    ? `document.querySelector('.gen-tile[data-win="${win}"]')?.dataset.filled === 'true'`
    : `document.querySelector('.gen-tile[data-win="${win}"]')?.dataset.filled === 'false' && !document.querySelector('.gen-slot[data-win="${win}"]')?.dataset.away`
