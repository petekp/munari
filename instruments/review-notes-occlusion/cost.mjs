// review-notes occlusion cost meters — what the occlusion test and the
// scene's frames cost the main thread, read beside run.mjs's pass checks.
//
// pairedCost reads the teapot body's raycast calls and time, and Chrome's
// script time, per rendered frame in three cases: the pointer at rest on a
// note, the pointer moving across it, and the wheel turning under a still
// pointer. Blocks alternate two arms in one page load: "every-frame" drops
// every mesh's kept hits once per frame, the reuse the walk had until
// 10 Dec 2026, and "kept" leaves them. frameCost reads Chrome's script time
// per frame at rest and while a drag turns the wheel. Neither asserts.

// Eight blocks in E K K E E K K E order, so a drift across the run weighs on
// both arms alike.
const ARMS = ['every-frame', 'kept', 'kept', 'every-frame', 'every-frame', 'kept', 'kept', 'every-frame']
const BLOCK_FRAMES = 60
const SETTLE_FRAMES = 5
// Two degrees each way keeps the rest point on Mara's uncovered note at -116°.
const WHEEL_SWING = (2 * Math.PI) / 180
const COST_FRAMES = 240

async function scriptMeter(page) {
  const cdp = await page.createCDPSession()
  await cdp.send('Performance.enable')
  return {
    read: async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'ScriptDuration').value * 1000,
    detach: () => cdp.detach(),
  }
}

const nextFrame = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => r())))

const ticks = (page, on) => page.evaluate(on => {
  if (!on) { cancelAnimationFrame(window.__costTick); return window.__costTicks }
  window.__costTicks = 0
  const tick = () => { window.__costTicks++; window.__costTick = requestAnimationFrame(tick) }
  window.__costTick = requestAnimationFrame(tick)
  return 0
}, on)

const round = (n, places = 3) => Math.round(n * 10 ** places) / 10 ** places

function summary(blocks) {
  const arms = {}
  for (const arm of new Set(blocks.map(b => b.arm))) {
    const mine = blocks.filter(b => b.arm === arm)
    const mean = key => round(mine.reduce((sum, b) => sum + b[key], 0) / mine.length)
    arms[arm] = { blocks: mine.length, scriptMsPerFrame: mean('scriptMsPerFrame'), bodyCallsPerFrame: mean('bodyCallsPerFrame'), bodyMsPerFrame: mean('bodyMsPerFrame') }
  }
  return arms
}

export async function pairedCost(page, { rest, from, to, wheel }) {
  const script = await scriptMeter(page)
  const holdWheel = angle => page.evaluate(a => window.__occ.holdWheel(a), angle)
  const sweep = i => {
    const f = Math.abs((i % 40) - 20) / 20
    return page.mouse.move(from.x + (to.x - from.x) * f, from.y + (to.y - from.y) * f)
  }
  const cases = {
    rest: { setup: () => page.mouse.move(rest.x, rest.y), step: async () => {} },
    moving: { setup: () => page.mouse.move(from.x, from.y), step: sweep },
    turning: { setup: () => page.mouse.move(rest.x, rest.y), step: i => holdWheel(wheel + WHEEL_SWING * Math.sin((i / BLOCK_FRAMES) * 2 * Math.PI)), teardown: () => holdWheel(null) },
  }
  await page.evaluate(() => window.__occ.meter(true))
  const out = {}
  try {
    for (const [name, entry] of Object.entries(cases)) {
      await entry.setup()
      for (let i = 0; i < 20; i++) await nextFrame(page)
      const blocks = []
      for (const arm of ARMS) {
        await page.evaluate(arm => window.__occ.arm(arm), arm)
        for (let i = 0; i < SETTLE_FRAMES; i++) { await entry.step(i); await nextFrame(page) }
        await page.evaluate(() => window.__occ.meterRead())
        await ticks(page, true)
        const t0 = await script.read()
        for (let i = 0; i < BLOCK_FRAMES; i++) { await entry.step(i); await nextFrame(page) }
        const ms = (await script.read()) - t0
        const frames = await ticks(page, false)
        const body = await page.evaluate(() => window.__occ.meterRead())
        blocks.push({ arm, frames, scriptMsPerFrame: round(ms / frames), bodyCallsPerFrame: round(body.calls / frames), bodyMsPerFrame: round(body.ms / frames) })
      }
      if (entry.teardown) await entry.teardown()
      out[name] = { arms: summary(blocks), blocks }
    }
  } finally {
    await page.evaluate(() => { window.__occ.meter(false); window.__occ.arm('kept') })
    await script.detach()
  }
  return out
}

// Script ms per rendered frame, counted by a rAF tick in the page, at rest
// with the pointer on a note and while a drag sweeps the wheel back and forth.
export async function frameCost(page, rest, stage) {
  const script = await scriptMeter(page)
  const measure = async (step) => {
    await ticks(page, true)
    const t0 = await script.read()
    for (let i = 0; i < COST_FRAMES; i++) { await step(i); await nextFrame(page) }
    const ms = (await script.read()) - t0
    const frames = await ticks(page, false)
    return { frames, scriptMsPerFrame: round(ms / frames) }
  }
  await page.mouse.move(rest[0], rest[1])
  for (let i = 0; i < 30; i++) await nextFrame(page)
  const atRest = await measure(async () => {})
  await page.mouse.move(stage.x, stage.y)
  await page.mouse.down()
  const turning = await measure(i => page.mouse.move(stage.x + Math.abs((i % 80) - 40) * 3, stage.y))
  await page.mouse.up()
  await script.detach()
  return { atRest, turning }
}
