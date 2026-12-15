// The Genie part of gate:lab-interactions: touch input on the dock, read
// through the scene's own markers (.gen-slot[data-away], .gen-tile[data-filled]).
// `ctx.page` is the page `go` last opened.
//
// A drag up from a filled dock tile restores its window. With the browser's
// default touch-action, Chrome claimed that drag as a pan and cancelled the
// pointer after about 30 px, so on a touch screen the restore never started
// while the same drag with a mouse worked (m2, 2026-12-15). A tap is not
// evidence here: a cancelled drag and a tap end in different events.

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
  return tile?.dataset.filled === 'false' && !slot?.dataset.away
}

async function centre(page, selector) {
  return page.$eval(selector, (element) => {
    const rect = element.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })
}

export async function walkGenie(ctx) {
  const { go, problems } = ctx
  await go('genie')
  const { page } = ctx
  // Touch emulation reloads the page.
  await page.setViewport({ width: 1200, height: 820, deviceScaleFactor: 1, hasTouch: true })
  const ready = await page.waitForFunction(
    () => ['ready', 'off'].includes(document.querySelector('.gen-page')?.dataset.geniePrewarm),
    { timeout: 30_000 },
  ).then(() => true, () => false)
  if (!ready) {
    problems.push('genie never finished building its pipelines after the touch reload')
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
  }
  await page.touchscreen.touchEnd()
  if (!(await page.waitForFunction(onDesk, { timeout: 10_000, polling: 'raf' }, win).then(() => true, () => false))) {
    problems.push(`genie: a touch drag up from ${win}'s dock tile did not restore it`)
  }
}
