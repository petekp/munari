// Fixture handoffs — how the gate asks the handoff fixture to lift and land,
// and waits for the presentation it asked for.
//
// The law: a step asks through the fixture's request and waits until the
// fixture reports the presentation it asked for. Motion steps time each press
// so the crossing ends mid-slide (runOn.ts, decisions.md #66).
//
// Ownership: cases.mjs names the cases and steps; handoffFixture.tsx owns the
// fixture page.

const fixturePresentation = (page, presentation, timeout) =>
  page.waitForFunction((want) => window.handoffFixture?.presentations.at(-1) === want, { timeout }, presentation)

export const fixtureHandoff = {
  async toScene(page, timeout) {
    await page.evaluate(() => window.handoffFixture.request(true))
    await fixturePresentation(page, 'scene', timeout)
  },
  async toPage(page, timeout) {
    await page.evaluate(() => window.handoffFixture.request(false))
    await fixturePresentation(page, 'page', timeout)
  },
}

// The run-on reads the bar along one straight run (runOn.ts), so each press is
// timed for the bar to land in the first half of the slide, 600 ms or more
// before it jumps back to its start. A lift pauses the bar on its first frame
// (decisions.md #66), so a lift aims at the bar's pose when pressed; aimed by
// its crossing, the second landing came 0 to 67 ms before that jump on 16 of
// 41 refused attempts in four runs of the motion fixtures (m2, 2026-12-10). Live content runs on in
// the scene, and a landing's length varies, so a landing aims by the last
// crossing the page made, or else the lift's. Pressed when the slide alone was
// in its first half, 2 of 2 first root landings in one run came within a frame
// of that jump (m2, 2026-12-10).
const AIM_FRAMES = 150
const pressMidSlide = (page, inScene) => page.evaluate(({ inScene, limit }) => new Promise((resolve, reject) => {
  const fixture = window.handoffFixture
  const crossings = (window.__hfCrossingMs ??= {})
  const crossingMs = inScene ? 0 : crossings[false] ?? crossings[true] ?? 0
  let frames = 0
  const check = () => {
    const landsAt = document.getAnimations()
      .filter((animation) => animation.animationName === 'hf-slide' && animation.playState === 'running')
      .map((animation) => {
        const timing = animation.effect?.getComputedTiming()
        return ((timing?.progress ?? 0) + crossingMs / Number(timing?.duration)) % 1
      })
    if (landsAt.every((progress) => progress >= 0.1 && progress < 0.5)) {
      const want = inScene ? 'scene' : 'page'
      const pressed = performance.now()
      const watch = () => {
        if (fixture.presentations.at(-1) === want) crossings[inScene] = performance.now() - pressed
        else requestAnimationFrame(watch)
      }
      fixture.request(inScene)
      requestAnimationFrame(watch)
      return resolve()
    }
    if (++frames > limit) return reject(new Error(`No running slide would land in the first half of its iteration within ${limit} frames; last aimed at ${landsAt.map((value) => value.toFixed(2)).join(', ')}`))
    requestAnimationFrame(check)
  }
  check()
}), { inScene, limit: AIM_FRAMES })
export const motionHandoff = {
  async toScene(page, timeout) {
    await pressMidSlide(page, true)
    await fixturePresentation(page, 'scene', timeout)
  },
  async toPage(page, timeout) {
    await pressMidSlide(page, false)
    await fixturePresentation(page, 'page', timeout)
  },
}
