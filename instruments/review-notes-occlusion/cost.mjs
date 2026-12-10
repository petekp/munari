// review-notes occlusion cost meters — what the occlusion test and the
// scene's frames cost the main thread, read beside run.mjs's pass checks.
//
// meterCost counts the teapot body's raycast calls and time per pointer move
// and per frame at rest; frameCost reads Chrome's script time per frame at
// rest and while a drag turns the wheel. Both assert nothing.

const SAMPLE_MOVES = 200
const REST_FRAMES = 120
const COST_FRAMES = 240

// Calls to the teapot body's raycast, and their main-thread time, per pointer
// move over Mara's uncovered note at -116° (one move per frame) and per frame
// with the pointer at rest there. The body is the 36,864-triangle mesh whose
// bounds enclose both notes, so every occlusion walk pays its triangle loop.
export async function meterCost(page, from, to) {
  const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => r())))
  await page.mouse.move(from.x, from.y)
  await frame()
  await page.evaluate(() => { window.__occ.meter(true); window.__occTicks = 0; const tick = () => { window.__occTicks++; window.__occTick = requestAnimationFrame(tick) }; window.__occTick = requestAnimationFrame(tick) })
  for (let k = 0; k < SAMPLE_MOVES; k++) {
    const f = (k % 100) / 99
    await page.mouse.move(from.x + (to.x - from.x) * f, from.y + (to.y - from.y) * f)
    await frame()
  }
  const moving = await page.evaluate(() => { cancelAnimationFrame(window.__occTick); return { ...window.__occ.meterRead(), frames: window.__occTicks } })
  const rest = await page.evaluate(async frames => {
    window.__occ.meterRead()
    const renders0 = window.__occ.renders()
    for (let i = 0; i < frames; i++) await new Promise(r => requestAnimationFrame(() => r()))
    return { frames, renders: window.__occ.renders() - renders0, ...window.__occ.meterRead() }
  }, REST_FRAMES)
  await page.evaluate(() => window.__occ.meter(false))
  const round = n => Math.round(n * 100) / 100
  return {
    moving: { moves: SAMPLE_MOVES, framesPerMove: round(moving.frames / SAMPLE_MOVES), callsPerMove: round(moving.calls / SAMPLE_MOVES), msPerMove: round(moving.ms / SAMPLE_MOVES) },
    rest: { frames: rest.frames, rendersPerFrame: round(rest.renders / rest.frames), callsPerFrame: round(rest.calls / rest.frames), msPerFrame: round(rest.ms / rest.frames) },
  }
}

// Script ms per rendered frame, counted by a rAF tick in the page, at rest
// with the pointer on a note and while a drag sweeps the wheel back and forth.
export async function frameCost(page, rest, stage) {
  const cdp = await page.createCDPSession()
  await cdp.send('Performance.enable')
  const scriptMs = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'ScriptDuration').value * 1000
  const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => r())))
  const ticks = on => page.evaluate(on => {
    if (!on) { cancelAnimationFrame(window.__costTick); return window.__costTicks }
    window.__costTicks = 0
    const tick = () => { window.__costTicks++; window.__costTick = requestAnimationFrame(tick) }
    window.__costTick = requestAnimationFrame(tick)
    return 0
  }, on)
  const measure = async (step) => {
    await ticks(true)
    const t0 = await scriptMs()
    for (let i = 0; i < COST_FRAMES; i++) { await step(i); await frame() }
    const ms = (await scriptMs()) - t0
    const frames = await ticks(false)
    return { frames, scriptMsPerFrame: Math.round((ms / frames) * 1000) / 1000 }
  }
  await page.mouse.move(rest[0], rest[1])
  for (let i = 0; i < 30; i++) await frame()
  const atRest = await measure(async () => {})
  await page.mouse.move(stage.x, stage.y)
  await page.mouse.down()
  const turning = await measure(i => page.mouse.move(stage.x + Math.abs((i % 80) - 40) * 3, stage.y))
  await page.mouse.up()
  await cdp.detach()
  return { atRest, turning }
}

