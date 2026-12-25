// Page helpers shared by the Genie parts of gate:lab-interactions: opening
// the scene at a phone size, waiting a frame, reading where an element is,
// and dragging a window by its titlebar.

export const DRAG_STEPS = 20
// Past the press's 8 px claim distance (CLAIM_PX, genieTuning.ts).
export const SIDEWAYS_CLAIM_PX = 12
export const DRAG_PX = 300

// The scene's own markers for a window in the dock and on the desk.
export const docked = (win) => {
  const tile = document.querySelector(`.gen-tile[data-win="${win}"]`)
  const slot = document.querySelector(`.gen-slot[data-win="${win}"]`)
  return tile?.dataset.filled === 'true' && slot?.dataset.away === 'true'
}
export const onDesk = (win) => {
  const tile = document.querySelector(`.gen-tile[data-win="${win}"]`)
  const slot = document.querySelector(`.gen-slot[data-win="${win}"]`)
  return tile?.dataset.filled === 'false' && slot !== null && !slot.dataset.away
}

export const geniePrewarmed = () => ['ready', 'off'].includes(document.querySelector('.gen-page')?.dataset.geniePrewarm)

export const lampSelector = (win) => `.gen-slot[data-win="${win}"] .gen-lamp[data-role="minimize"]`
export const nextFrame = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())))

export async function centre(page, selector) {
  return page.$eval(selector, (element) => {
    const rect = element.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })
}

export async function openGenie(ctx, viewport) {
  await ctx.go('genie', { hasTouch: true, viewport: { deviceScaleFactor: 1, ...viewport } })
  const ready = await ctx.page.waitForFunction(geniePrewarmed, { timeout: 30_000 }).then(() => true, () => false)
  if (!ready) {
    ctx.problems.push('genie never finished building its pipelines')
    return false
  }
  // The layout checks measure text, which wraps differently in a fallback face.
  await ctx.page.evaluate(() => document.fonts.ready)
  const missing = await ctx.page.evaluate(() => ['Archivo', 'Bodoni Moda'].filter((family) => ![...document.fonts].some((face) => face.family.replaceAll('"', '') === family && face.status === 'loaded')))
  if (missing.length > 0) ctx.problems.push(`genie: ${missing.join(' and ')} did not load, so text was measured in a fallback face`)
  return missing.length === 0
}

// ── phone frames and window drags ─────

export const PHONE = { width: 390, height: 844 }
// Shorter still, the back window's titlebar leaves the top by design, but
// the working window keeps its height and stays above the dock.
export const SHORTER_PHONE = { width: 360, height: 480 }
// The phone frame a drag is shrunk to mid-drag.
export const RESIZED_PHONE = { width: 390, height: 550 }
export const WINDOWS = ['quadrato', 'cerchio', 'triangolo', 'scheda']
export const sunkWindows = (windows) =>
  windows.filter((win) => {
    const slot = document.querySelector(`.gen-slot[data-win="${win}"]`)
    const tile = document.querySelector(`.gen-tile[data-win="${win}"]`)
    return !slot || !tile || slot.getBoundingClientRect().bottom > tile.getBoundingClientRect().top
  })
export async function setFrame(page, { width, height }) {
  await page.setViewport({ width, height, deviceScaleFactor: 1, hasTouch: true })
  await nextFrame(page)
  await nextFrame(page)
}
// Presses a window's titlebar and drags it `dy` px, leaving it held.
// The drag first goes sideways, past the press's claim distance: a pull
// that starts straight down pours the window into the dock instead of
// moving it (GenieGestures.tsx).
export async function dragTitlebar(page, win, dy) {
  const bar = await centre(page, `.gen-slot[data-win="${win}"] .gen-title`)
  await page.mouse.move(bar.x, bar.y)
  await page.mouse.down()
  await page.mouse.move(bar.x + SIDEWAYS_CLAIM_PX, bar.y)
  await nextFrame(page)
  for (let step = 1; step <= DRAG_STEPS; step++) {
    await page.mouse.move(bar.x + SIDEWAYS_CLAIM_PX, bar.y + (dy * step) / DRAG_STEPS)
    await nextFrame(page)
  }
  return { x: bar.x + SIDEWAYS_CLAIM_PX, y: bar.y }
}
export const roomBelow = (win) =>
  document.querySelector('.gen-desk').getBoundingClientRect().bottom - document.querySelector(`.gen-slot[data-win="${win}"]`).getBoundingClientRect().bottom
// Runs a check in the page and records a problem naming whatever it returns.
export async function expectNone(ctx, describe, check, ...args) {
  const found = await ctx.page.evaluate(check, ...args)
  if (found.length > 0) ctx.problems.push(`genie: ${describe(found.join(', '))}`)
}
