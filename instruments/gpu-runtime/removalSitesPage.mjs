// Removal sites page — the fixture page the removal site checks open, and the
// reads they share: its draw count, a card's composited pixel, and a removal
// after a frame's draw (`removalSitesFixture.tsx` owns what each reads).

import assert from 'node:assert/strict'
import { fixturePagePlugin } from './helpers.mjs'

const BACKGROUND = '#0b0d10'
export const removalSitesFixturePlugin = fixturePagePlugin('gpu-runtime-removal-sites', { '/__removal-sites.html': 'removalSitesFixture.tsx' }, BACKGROUND)

// A frame drawn after the resize the case dispatches, with room for a busy runner.
export const FRAME_WAIT_MS = 5_000
const CARD_RGB = [0xe8, 0xe8, 0xf0]
const CARD_LEVELS = 12

export const readStats = (page) => () => page.evaluate(() => window.removalSitesProof.stats())

export const settle = (page, frames) => page.evaluate((count) => new Promise((resolve) => {
  let left = count
  const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
  requestAnimationFrame(step)
}), frames)

/** The composited pixel inside a card's padding, and whether it is the card's color. */
export async function cardShown(page, slotId) {
  const box = await page.$eval(`#${slotId}`, (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y }
  })
  const shot = await page.screenshot({ clip: { x: box.x + 8, y: box.y + 8, width: 1, height: 1 }, captureBeyondViewport: false, encoding: 'base64' })
  const rgb = await page.evaluate(async (data) => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + data
    await image.decode()
    const context = new OffscreenCanvas(1, 1).getContext('2d')
    context.drawImage(image, 0, 0)
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
  }, shot)
  return { rgb, shown: rgb.every((value, i) => Math.abs(value - CARD_RGB[i]) <= CARD_LEVELS) }
}

export async function openFixture(browser, baseUrl, query, dpr, errors) {
  const page = await browser.newPage()
  await page.setViewport({ width: 800, height: 400, deviceScaleFactor: dpr })
  page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })
  await page.goto(`${baseUrl}/__removal-sites.html?${query}`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.removalSitesProof?.ready, { timeout: 20_000 })
  return page
}

export async function removeAfterDraw(page, name) {
  const removal = await page.evaluate((waitMs) => {
    const removed = window.removalSitesProof.removeAfterDraw()
    window.dispatchEvent(new Event('resize'))
    return Promise.race([removed, new Promise((resolve) => setTimeout(() => resolve(null), waitMs))])
  }, FRAME_WAIT_MS)
  assert.ok(removal, `${name}: the canvas drew no frame within ${FRAME_WAIT_MS} ms of the resize, so nothing was removed`)
  return removal
}

