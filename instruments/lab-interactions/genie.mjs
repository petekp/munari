// The Genie part of gate:lab-interactions: touch input on the dock, read
// through the scene's own markers (.gen-slot[data-away], .gen-tile[data-filled]).
// `ctx.page` is the page `go` last opened.
//
// A drag up from a filled dock tile restores its window. With the browser's
// default touch-action, Chrome claimed that drag as a pan and cancelled the
// pointer after about 30 px, so on a touch screen the restore never started
// while the same drag with a mouse worked (m2, 2026-12-15). A release that
// never claimed the drag restores as a tap, so the walk requires the window
// to have left the dock before the finger lifts. The scene reads the finger
// in its frames, so each move waits for one.

const DRAG_STEPS = 20
const DRAG_PX = 300

const docked = (win) => {
  const tile = document.querySelector(`.gen-tile[data-win="${win}"]`)
  const slot = document.querySelector(`.gen-slot[data-win="${win}"]`)
  return tile?.dataset.filled === 'true' && slot?.dataset.away === 'true'
}
const onDesk = (win) => {
  const tile = document.querySelector(`.gen-tile[data-win="${win}"]`)
  const slot = document.querySelector(`.gen-slot[data-win="${win}"]`)
  return tile?.dataset.filled === 'false' && slot !== null && !slot.dataset.away
}
// How far the window is toward its dock tile, 1 docked (Genie.tsx writeSlot).
const dockProgress = (win) => Number(document.querySelector(`.gen-tile[data-win="${win}"]`)?.style.getPropertyValue('--gen-progress') || 1)
const LEFT_DOCK = 0.9
const nextFrame = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())))

async function centre(page, selector) {
  return page.$eval(selector, (element) => {
    const rect = element.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })
}

export async function walkGenie(ctx) {
  const { go, problems } = ctx
  await go('genie', { hasTouch: true })
  const { page } = ctx
  const ready = await page.waitForFunction(
    () => ['ready', 'off'].includes(document.querySelector('.gen-page')?.dataset.geniePrewarm),
    { timeout: 30_000 },
  ).then(() => true, () => false)
  if (!ready) {
    problems.push('genie never finished building its pipelines')
    return
  }
  const win = 'quadrato'
  const lamp = await centre(page, `.gen-slot[data-win="${win}"] .gen-lamp[data-role="minimize"]`)
  await page.touchscreen.tap(lamp.x, lamp.y)
  if (!(await page.waitForFunction(docked, { timeout: 10_000, polling: 'raf' }, win).then(() => true, () => false))) {
    problems.push(`genie: a tap on ${win}'s minimize lamp did not dock it`)
    return
  }
  const tile = await centre(page, `.gen-tile[data-win="${win}"]`)
  await page.touchscreen.touchStart(tile.x, tile.y)
  for (let step = 1; step <= DRAG_STEPS; step++) {
    await page.touchscreen.touchMove(tile.x, tile.y - (step * DRAG_PX) / DRAG_STEPS)
    await nextFrame(page)
  }
  await nextFrame(page)
  const progress = await page.evaluate(dockProgress, win)
  await page.touchscreen.touchEnd()
  if (!(progress < LEFT_DOCK)) {
    problems.push(`genie: a touch drag up from ${win}'s dock tile left it at progress ${progress} before release, so the drag never took the window`)
    return
  }
  if (!(await page.waitForFunction(onDesk, { timeout: 10_000, polling: 'raf' }, win).then(() => true, () => false))) {
    problems.push(`genie: a touch drag up from ${win}'s dock tile did not restore it`)
  }
}
