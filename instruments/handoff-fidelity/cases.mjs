// Handoff-fidelity cases — what the gate drives, and where.
//
// A case loads one page and runs steps. Each step may set up page state, then
// hands the Surface to the scene and back, so it makes exactly two hold
// changes. run.mjs records them and judges both handoffs.

import { LAMP_DEADLINE_MS } from '../lampDeadline.mjs'
import { fixtureHandoff, motionHandoff } from './fixtureHandoffs.mjs'

const settleFrames = (page, count) => page.evaluate((frames) => new Promise((resolve) => {
  let left = frames
  const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
  requestAnimationFrame(step)
}), count)

// Longer than the scene copy's settle after a resize (capture-fidelity, 2026-12).
const RESIZE_SETTLE_FRAMES = 90

const fixtureSteps = [
  { name: 'plain', ...fixtureHandoff },
  {
    name: 'focus',
    async prepare(page) {
      await page.evaluate(() => {
        const field = document.getElementById('email')
        if (!field) throw new Error('The fixture has no #email field')
        field.blur()
      })
      // A keyboard focus, so :focus-visible matches and the page draws the ring.
      // Tab also selects the field's value; the selection step covers that, so
      // the caret goes to the end and this step judges the ring alone.
      await page.keyboard.press('Tab')
      await page.keyboard.press('End')
      const focused = await page.evaluate(() => document.activeElement?.id === 'email' && document.activeElement.matches(':focus-visible'))
      if (!focused) throw new Error('Tab did not give #email a visible focus')
    },
    ...fixtureHandoff,
  },
  {
    name: 'selection',
    // A snapDOM copy draws no selection highlight (decisions.md #91). The page
    // frame before the plain step's lift shows the form without one.
    highlightExcepted: { engines: ['snapdom'], without: 'plain' },
    // From the first line's fifth character to the third line's end, so the
    // selection crosses two line breaks.
    async prepare(page) {
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        const text = document.getElementById('note')?.firstChild
        if (!(text instanceof Text)) throw new Error('The fixture has no #note text')
        getSelection()?.setBaseAndExtent(text, text.length - 12, text, 4)
      })
    },
    ...fixtureHandoff,
  },
  {
    // The form grows half a pixel while the scene holds it. At landing the
    // page slot must already have the new height, or the line below moves.
    name: 'resize',
    async prepare(page) {
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        getSelection()?.removeAllRanges()
      })
    },
    async toScene(page, timeout) {
      await fixtureHandoff.toScene(page, timeout)
      // Past the handoff's window, so the growth is judged only at landing.
      await settleFrames(page, 10)
      await page.evaluate(() => {
        const form = document.getElementById('form')
        if (!form) throw new Error('The fixture has no #form')
        form.style.paddingBottom = '14.5px'
      })
      await settleFrames(page, RESIZE_SETTLE_FRAMES)
    },
    toPage: fixtureHandoff.toPage,
  },
]

// Layouts that put the form, its height or the canvas off the device-pixel grid,
// and two that round the form's corners, the only edge where a delta of one
// is accepted (decisions.md #92). rounded-dark (decisions.md #118) fits the Surface to the form,
// so the /gpu chrome walk reaches the form's 6 px corners, and its dark
// border shows a coverage error of a few percent that #d4d4d4 at 12 px hides. The whole-pixel layout starts the form on an
// odd device pixel at DPR 1, where a square corner's neighbours in a 2×2
// fragment quad lie outside the form; the corner mask once drew that corner
// 23 levels off the page there. translated-quarter moves an ancestor of the
// Surface by a quarter pixel with a transform, which only the page slot's
// device-grid offset puts back on the grid (surfacePageSlotDeviceGrid.ts).
// shadowed pads a soft drop shadow inside the Surface, whose tail stores alpha
// 1/255, the faintest the alpha discard floor keeps (decisions.md #119). It
// runs the plain handoff alone: at DPR 2 a 14.5 px form, as resize sets,
// differs on 2 shadow px by one level, also when set before the lift (root,
// both engines, 2026-12-12; cause not diagnosed).
// translated-inexact shifts it by 0.3 px, which no float holds exactly, so
// the probes that measure the block read its scale a few parts in 10^8 off 1;
// a slot size divided out of a rect then cut the resized form a row short
// (surfaceHostSpace.ts). It records native only until the snapDOM focus and
// selection steps match the page at that shift.
const fixtureLayouts = [
  { name: 'whole', query: { left: '1', top: '1' } },
  { name: 'offset-quarter', query: { top: '0.25' } },
  { name: 'translated-quarter', query: { shift: '0.25' } },
  { name: 'translated-inexact', query: { shift: '0.3' }, engines: ['native'] },
  { name: 'offset-half', query: { top: '0.5', note: '18.5px' } },
  { name: 'canvas-between-pixels', query: { canvasTop: '0.5' } },
  { name: 'canvas-fractional-height', query: { canvasHeight: '461.7' } },
  { name: 'rounded', query: { radius: '12' } },
  { name: 'rounded-dark', query: { radius: '6', border: '#111', fit: '1' } },
  { name: 'shadowed', query: { shadow: '1' }, steps: fixtureSteps.filter(step => step.name === 'plain') },
]

// A bar that slides forever, captured once or live. Its motion runs through
// the handoff, so only the first frame after each handoff is compared, as in
// the lab scenes below, and the frame after each landing must show the bar
// one frame of travel on (runOn.ts, decisions.md #66). It lifts a second
// time, because a landing can leave the capture copy the next lift shows at
// an old pose.
const motionSteps = [{ name: 'plain', ...motionHandoff }, { name: 'repeat', ...motionHandoff }]
const motionLayouts = [
  { name: 'motion', query: { motion: '1' }, window: 1, runOn: true, steps: motionSteps },
  { name: 'motion-live', query: { motion: '1', live: '1' }, window: 1, runOn: true, steps: motionSteps },
]

export function fixtureCases() {
  return ['gpu', 'root'].flatMap(entry => [...fixtureLayouts, ...motionLayouts].map(layout => ({
    name: `fixture/${entry}/${layout.name}`,
    entry,
    window: layout.window,
    runOn: layout.runOn ?? false,
    url(base, engine) {
      const url = new URL('/__handoff-fidelity.html', base)
      url.search = new URLSearchParams({ entry, ...layout.query }).toString()
      if (engine === 'snapdom') url.searchParams.set('engine', engine)
      return url.href
    },
    async ready(page, timeout) {
      await page.waitForFunction(() => Array.isArray(window.handoffFixture?.presentations), { timeout })
      await settleFrames(page, 10)
    },
    exclude: [],
    include: ['#below'],
    allowed: [],
    engines: layout.engines,
    steps: layout.steps ?? fixtureSteps,
  })))
}

// ── lab scenes ─────────────────────────────────────────────────────────────
//
// Each scene step presses the control a user presses, then waits until the
// hold has been still for QUIET_FRAMES: long enough for the longest lab
// animation between two hold changes (a 1.9 s crossing in refraction and
// gallery), so every change an action causes is credited to that action.
//
// A scene whose own motion starts at the handoff (a lift, a warp, a crossing)
// is judged on the first frame the other presenter shows: that frame must
// equal the last frame of the one before, and the frames after it are the
// motion the scene intends. `motion: true` marks those scenes. `exclude`
// names page controls over the Surface that a handoff changes on purpose,
// such as a crossing's own button turning enabled. `scaled` names images
// that may draw one level off where they draw at a size other than their
// natural size. `transformed` names content that may draw two levels off
// where it draws rotated or scaled. `allowed` names the residual difference a
// decision accepts on one step's handoffs (allowance.ts).
// `media` emulates CSS media features from before the page loads.

const QUIET_FRAMES = 150
// A press's hold changes and their quiet must come within this many page
// frames. A budget in frames, like the quiet it waits for: controls,
// logo-still and gallery ran out of a 60 s wait on the hosted runner's
// software renderer (run 48561874248, 2026-12-10). In a later hosted run
// (48640347433), frames averaged 0.15 to 1.6 s and every press that settled
// did so within 171 frames. At 1.6 s a frame, 300 frames stay under
// recorders.mjs PROTOCOL_TIMEOUT_MS.
const HOLD_WAIT_FRAMES = 300
// Enough for the hover to paint and a capture of it to land.
const HOVER_FRAMES = 10

const holdChanges = (page) => page.evaluate(() => window.__handoffHoldMarker.changes.length)

function waitQuiet(page, before) {
  return page.evaluate((before, quiet, budget) => new Promise((resolve, reject) => {
    const marker = window.__handoffHoldMarker
    const started = Date.now()
    let seen = marker.changes.length
    let still = 0
    let frames = 0
    const step = () => {
      frames++
      const count = marker.changes.length
      if (count === seen) still++
      else {
        seen = count
        still = 0
      }
      if (count > before && still >= quiet) return resolve(count)
      if (frames >= budget) return reject(new Error(`No hold change settled within ${budget} page frames (${count - before} so far, ${Date.now() - started} ms)`))
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }), before, QUIET_FRAMES, HOLD_WAIT_FRAMES)
}

async function findControl(page, selector, text) {
  const handle = await page.waitForFunction((selector, text) =>
    [...document.querySelectorAll(selector)].find((element) => !text || new RegExp(text).test(element.textContent ?? '')) ?? null,
  {}, selector, text ?? null)
  const element = handle.asElement()
  if (!element) throw new Error(`No ${selector}${text ? ` reading /${text}/` : ''}`)
  return element
}

/** Rests the pointer on a step's first control and waits until the page has painted the hover. */
export async function hoverControl(page, { selector, text }) {
  const element = await findControl(page, selector, text)
  await element.hover()
  await settleFrames(page, HOVER_FRAMES)
  const hovered = await element.evaluate((node) => node.matches(':hover'))
  await element.dispose()
  if (!hovered) throw new Error(`The pointer does not hover ${selector}${text ? ` reading /${text}/` : ''}`)
}

async function press(page, selector, text) {
  const element = await findControl(page, selector, text)
  // A user's pointer reaches a control frames before it presses it, so the
  // page has painted the hover by the press. element.click() alone moves,
  // presses and releases inside one frame, and the hover first painted in
  // the frame the handoff started: the candidates ripple lift differed by
  // the button's hover fill alone (7,366 px at DPR 1, 2026-12-05).
  await element.hover()
  await settleFrames(page, HOVER_FRAMES)
  await element.click()
  await element.dispose()
}

const pressing = (selector, text) => async (page) => {
  const before = await holdChanges(page)
  await press(page, selector, text)
  await waitQuiet(page, before)
}

// A click that leaves focus where it is, so a field keeps its focus and
// selection while its Surface crosses.
const clicking = (selector, text) => async (page) => {
  const before = await holdChanges(page)
  const element = await findControl(page, selector, text)
  await element.evaluate((node) => node.click())
  await element.dispose()
  await waitQuiet(page, before)
}

// A slider hands off when its value crosses a threshold, not on one press: the
// arrow key repeats until the hold changes, then stops, so the frames judged
// are the ones a user pressing that key would see.
const SLIDER_STEP_FRAMES = 2
const SLIDER_MAX_STEPS = 80

// Focusing a control below the fold scrolls the page. The scroll settles
// before the first press, so the frame before a handoff already shows it.
async function focusInView(page, selector) {
  await page.$eval(selector, (element) => element.scrollIntoView({ block: 'center' }))
  await page.focus(selector)
  await settleFrames(page, HOVER_FRAMES)
}

const sliding = (selector, key) => async (page) => {
  const before = await holdChanges(page)
  await page.focus(selector)
  for (let step = 0; step < SLIDER_MAX_STEPS && (await holdChanges(page)) === before; step++) {
    await page.keyboard.press(key)
    await settleFrames(page, SLIDER_STEP_FRAMES)
  }
  await waitQuiet(page, before)
}

const toggle = (name, selector, toScene, toPage, more = {}) => ({
  name,
  control: { selector, text: more.startsInScene ? toPage : toScene },
  toScene: pressing(selector, toScene),
  toPage: pressing(selector, toPage),
  ...more,
})

const labScenes = [
  // The site's home page. Its seam hands the form to the scene when it comes
  // within reach of the form's right edge, while the form is still flat.
  { scene: 'home', entry: 'gpu', inScene: true, exclude: ['.home-seam-handle'], ready: '.home-seam-handle', steps: [{ name: 'seam', startsInScene: true, prepare: (page) => focusInView(page, '.home-seam-handle'), toPage: sliding('.home-seam-handle', 'ArrowRight'), toScene: sliding('.home-seam-handle', 'ArrowLeft') }] },
  { scene: 'gpu-studio', entry: 'gpu', inScene: true, motion: true, steps: [toggle('flight', '[data-testid=flight-toggle]', 'Lift card', 'Land card', { startsInScene: true }), {
    name: 'note',
    startsInScene: true,
    control: { selector: '[data-testid=flight-toggle]', text: 'Land card' },
    // snapDOM draws no selection highlight (decisions.md #91).
    highlightExcepted: { engines: ['snapdom'], without: 'flight' },
    async prepare(page) {
      await page.$eval('[data-testid=flight-note]', (field) => {
        if (!(field instanceof HTMLInputElement)) throw new Error('The flight note is not an input')
        field.focus()
        field.select()
      })
    },
    toPage: clicking('[data-testid=flight-toggle]', 'Land card'),
    toScene: clicking('[data-testid=flight-toggle]', 'Lift card'),
  }, {
    name: 'card-selection',
    startsInScene: true,
    control: { selector: '[data-testid=flight-toggle]', text: 'Land card' },
    highlightExcepted: { engines: ['snapdom'], without: 'flight' },
    async prepare(page) {
      await page.$eval('[data-testid=flight-card-root]', (card) => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        const texts = [...card.querySelectorAll('span')].map((span) => span.firstChild)
        const title = texts.find((node) => node?.textContent === 'Flight MN-204')
        const seat = texts.find((node) => node?.textContent === 'Seat 14A')
        if (!(title instanceof Text) || !(seat instanceof Text)) throw new Error('The flight card has no title or seat text')
        getSelection()?.setBaseAndExtent(title, 4, seat, seat.length)
      })
    },
    toPage: clicking('[data-testid=flight-toggle]', 'Land card'),
    toScene: clicking('[data-testid=flight-toggle]', 'Lift card'),
  }] },
  { scene: 'controls', entry: 'root', motion: true, ready: '.controls-mode button', steps: [toggle('toggle', '.controls-mode button', 'Show in 3D', 'Return to page')] },
  { scene: 'postcard', entry: 'root', motion: true, transformed: ['.postcard-stamp'], ready: '.postcard-btn', steps: [toggle('lift', '.postcard-btn', 'Lift the postcard', 'Return to page')] },
  { scene: 'logo', entry: 'root', query: { probe: 'still' }, exclude: ['[data-ground="ink"]'], transformed: ['.logo-letter'], ready: '[data-ground] button', steps: [{ name: 'renderer', control: { selector: '.logo-panel-row button', text: '^3D$' }, prepare: (page) => press(page, '[data-ground] button', '^Tweaks$'), toScene: pressing('.logo-panel-row button', '^3D$'), toPage: pressing('.logo-panel-row button', '^HTML$') }] },
  { scene: 'logo', entry: 'root', query: { probe: 'upright' }, engines: ['native'], exclude: ['[data-ground="ink"]'], ready: '[data-ground] button', steps: [{ name: 'renderer', control: { selector: '.logo-panel-row button', text: '^3D$' }, prepare: (page) => press(page, '[data-ground] button', '^Tweaks$'), toScene: pressing('.logo-panel-row button', '^3D$'), toPage: pressing('.logo-panel-row button', '^HTML$') }] },
  // Genie's windows hold figures whose dashes a CSS animation moves and marks a
  // rAF loop moves, on every frame, so no two page frames match while they
  // run: 14 of 16 handoffs failed, up to 3,197 px at DPR 2 (m2, 2026-12-07).
  // The scene stills both and keeps its minimize flight under reduced motion.
  { scene: 'genie', entry: 'root', motion: true, allowed: [{ step: 'minimize', engine: 'snapdom', density: 2, direction: 'scene-to-page', occurrence: 2, pixels: 1, levels: 19, decision: 106 }], media: [{ name: 'prefers-reduced-motion', value: 'reduce' }], ready: '.gen-lamp[data-role="minimize"]', steps: [{ name: 'minimize', control: { selector: '.gen-lamp[data-role="minimize"]' }, toScene: pressing('.gen-lamp[data-role="minimize"]'), toPage: pressing('.gen-tile[data-win][data-filled]') }] },
  { scene: 'refraction', entry: 'gpu', motion: true, exclude: ['.refraction-scrub', 'button.refraction-cross', '.refraction-readout'], ready: 'button.refraction-cross', steps: [toggle('cross', 'button.refraction-cross', 'cross', 'return')] },
  // A card's 1280 by 720 photograph covers a 432 by 513 CSS px box, a scale of
  // 0.71 at DPR 1 and 1.43 at DPR 2. Chrome's page and capture resamplings of
  // it differ by one level on 6 to 64 px per handoff (decisions.md #100).
  { scene: 'gallery', entry: 'root', motion: true, exclude: ['.gallery-hud'], scaled: ['.gallery-figure img'], ready: 'button.gallery-cross', steps: [toggle('cross', 'button.gallery-cross', 'cross', 'cross')] },
  // These hand back by themselves when their motion ends, inside the press's quiet wait.
  { scene: 'candidates', entry: 'root', motion: true, ready: '.cand-btn', steps: [{ name: 'ripple', control: { selector: '.cand-btn', text: 'Save changes' }, toScene: pressing('.cand-btn', 'Save changes'), toPage: null }] },
  { scene: 'candidates', query: { candidate: 'dissolve' }, entry: 'root', motion: true, ready: '.cand-slot__hit', steps: [{ name: 'dissolve', control: { selector: '.cand-slot__hit' }, toScene: pressing('.cand-slot__hit'), toPage: null }] },
]

// A case is its spec, with the fields the runner reads in another form
// overridden. A hand-kept field list once dropped `engines`, so
// scene/logo-upright recorded on snapDOM too (PR #209).
export function sceneCases(specs = labScenes) {
  return specs.map((spec) => ({
    ...spec,
    name: `scene/${spec.scene}${spec.query ? `-${Object.values(spec.query).join('-')}` : ''}`,
    url(base, engine) {
      const url = new URL('/', base)
      url.search = new URLSearchParams({ scene: spec.scene, ...spec.query, lampDeadlineMs: String(LAMP_DEADLINE_MS) }).toString()
      if (engine === 'snapdom') url.searchParams.set('capture', 'snapdom')
      url.search += '&bare'
      return url.href
    },
    async ready(page, timeout) {
      if (spec.ready) await page.waitForSelector(spec.ready, { timeout })
      if (spec.inScene) {
        await page.waitForFunction(() => document.querySelector('[data-gpu-page-slot]')?.style.visibility === 'hidden' ||
          document.querySelector('[inert][aria-hidden="true"]') != null, { timeout })
      }
      await settleFrames(page, 60)
    },
    window: spec.motion ? 1 : undefined,
    exclude: spec.exclude ?? [],
    allowed: spec.allowed ?? [],
  }))
}

export { settleFrames }
