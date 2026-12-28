// Surface occlusion cost — what the occlusion test costs the main thread, read
// beside run.mjs's click checks.
//
// It reads the post's raycast calls and time, and Chrome's script time, per
// rendered frame in three cases: the pointer at rest on the card, the pointer
// moving across it, and the post and the bend moving under a still pointer.
// Blocks alternate two arms in one page load. "every-frame" drops every mesh's
// kept hits once per frame, the reuse the walk had until 10 Dec 2026, and "kept"
// leaves them. Headless Chrome paces frames at 60 Hz, so this reads script time
// and not frame rate.

// Eight blocks in this order, so a drift across the run weighs on both arms alike.
const ARMS = ['every-frame', 'kept', 'kept', 'every-frame', 'every-frame', 'kept', 'kept', 'every-frame']
const BLOCK_FRAMES = 60
const SETTLE_FRAMES = 5
const SWAY_PX = 2
const SWEEP_PX = 60

const round = (n) => Math.round(n * 1000) / 1000

const inPage = (page, name, value) => page.evaluate(([name, value]) => window.__occlusion[name](value), [name, value])

function summary(blocks) {
  return Object.fromEntries(['every-frame', 'kept'].map((arm) => {
    const mine = blocks.filter((block) => block.arm === arm)
    const mean = (key) => round(mine.reduce((sum, block) => sum + block[key], 0) / mine.length)
    return [arm, { blocks: mine.length, scriptMsPerFrame: mean('scriptMsPerFrame'), postCallsPerFrame: mean('postCallsPerFrame'), postMsPerFrame: mean('postMsPerFrame') }]
  }))
}

/** The three cases with the pointer on the card at `at`. The caller sets forgetEachFrame again. */
export async function pairedCost(page, at, frames) {
  const cdp = await page.createCDPSession()
  await cdp.send('Performance.enable')
  const scriptMs = async () => (await cdp.send('Performance.getMetrics')).metrics.find((metric) => metric.name === 'ScriptDuration').value * 1000
  const cases = {
    rest: async () => {},
    moving: (i) => page.mouse.move(at.x + Math.abs((i % 40) - 20) / 20 * SWEEP_PX, at.y),
    turning: (i) => inPage(page, 'sway', SWAY_PX * Math.sin((i / BLOCK_FRAMES) * 2 * Math.PI)),
  }
  const out = {}
  await inPage(page, 'meter', true)
  try {
    for (const [name, step] of Object.entries(cases)) {
      await page.mouse.move(at.x, at.y)
      const blocks = []
      for (const arm of ARMS) {
        await inPage(page, 'forgetEachFrame', arm === 'every-frame')
        // fixed-wait: the arm's first frames still hold the other arm's hits.
        for (let i = 0; i < SETTLE_FRAMES; i++) { await step(i); await frames(page, 1) }
        await inPage(page, 'readMeter')
        const before = await scriptMs()
        // fixed-wait: a cost per frame is measured over a set number of frames.
        const drawn = await drawnDuring(page, async () => { for (let i = 0; i < BLOCK_FRAMES; i++) { await step(i); await frames(page, 1) } })
        const ms = (await scriptMs()) - before
        const post = await inPage(page, 'readMeter')
        blocks.push({ arm, frames: drawn, scriptMsPerFrame: round(ms / drawn), postCallsPerFrame: round(post.calls / drawn), postMsPerFrame: round(post.ms / drawn) })
      }
      await inPage(page, 'sway', 0)
      out[name] = { arms: summary(blocks), blocks }
    }
  } finally {
    await inPage(page, 'meter', false)
    await cdp.detach()
  }
  return out
}

/** How many frames the page drew while `act` ran, which can be more than `act` waited for. */
async function drawnDuring(page, act) {
  await page.evaluate(() => {
    window.__drawn = 0
    const tick = () => { window.__drawn++; window.__drawnTick = requestAnimationFrame(tick) }
    window.__drawnTick = requestAnimationFrame(tick)
  })
  await act()
  return page.evaluate(() => { cancelAnimationFrame(window.__drawnTick); return window.__drawn })
}
