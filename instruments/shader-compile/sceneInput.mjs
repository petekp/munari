// Scene input — the first input that makes a scene build its own node
// materials, for the scenes that build none on load.
//
// Each entry mirrors how a person first moves that scene's content into 3D.
// Without one, gallery never built a material and its step failed with "did
// not reach its state" (2026-12-02, m2). A scene not listed builds its
// materials on load; run.mjs fails when an entry names a scene it does not
// open.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// The bound on everything a step does before its state wait, run.mjs's page
// default: loading the scene, then its input. The state wait starts after it.
// The slowest step measured, a page waiting for the lamp to be ready, took
// 34 s at 1 to 4 frames a second on a hosted runner's software GPU
// (2026-12-02, CI); this bound is 3.5 times that.
export const INPUT_DEADLINE_MS = 120_000

const press = async (page, selector) => (await page.waitForSelector(selector)).click()
// React owns a range input's value, so the value goes in through the native
// setter, which React's change tracking sees. A scene may ignore its scrubber
// until it is ready, so this repeats until the input keeps the value.
const scrub = async (page, selector, value) => {
  const began = Date.now()
  while (Date.now() - began < INPUT_DEADLINE_MS) {
    const kept = await page.$eval(
      selector,
      (el, v) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(v))
        el.dispatchEvent(new Event('input', { bubbles: true }))
        return Number(el.value) === v
      },
      value,
    )
    if (kept) return
    await sleep(250)
  }
  throw new Error(`${selector} did not keep ${value}`)
}
export const SCENE_INPUT = {
  candidates: async (page) => press(page, '[data-api-live] .cand-btn--primary'),
  controls: async (page) => press(page, '.controls-mode button:not([disabled])'),
  // Gallery's crossing scrubber: any point strictly inside the crossing hands
  // both cards to the scene.
  gallery: async (page) => {
    await page.waitForSelector('canvas[data-engine]')
    await scrub(page, '.gallery-scrub', 0.5)
  },
  // The stress page mounts no section until a run starts. These three
  // sections are the ones that build node materials.
  stress: async (page) => {
    const url = new URL(page.url())
    url.searchParams.set('only', 'materials-three,environment,capture-transition')
    url.searchParams.set('run', 'all')
    await page.goto(url.href, { waitUntil: 'load' })
  },
}
