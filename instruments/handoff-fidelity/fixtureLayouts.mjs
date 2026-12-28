// Handoff-fidelity fixture layouts — the steps each fixture case runs and the
// layouts that place the form, per entry. cases.mjs turns them into cases.

import { fixtureHandoff, motionHandoff } from './fixtureHandoffs.mjs'

export const settleFrames = (page, count) => page.evaluate((frames) => new Promise((resolve) => {
  let left = frames
  const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
  requestAnimationFrame(step)
}), count)

// Longer than the scene copy's settle after a resize (capture-fidelity, 2026-12).
const RESIZE_SETTLE_FRAMES = 90

export const fixtureSteps = [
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
    // The page frame before the plain step's lift shows the form without one.
    highlight: { without: 'plain' },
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
// runs the plain handoff alone. At DPR 2, when the form is 0.5, 14.5 or 15 px
// taller, Chrome's page raster moves 2 to 4 shadow px by one level, while the
// capture keeps the values the page shows at its original height (root,
// native, M2, 2026-12-12).
// translated-inexact shifts it by 0.3 px, which no float holds exactly, so
// the probes that measure the block read its scale a few parts in 10^8 off 1;
// a slot size divided out of a rect then cut the resized form a row short
// (surfaceHostSpace.ts). It records native only until the snapDOM focus and
// selection steps match the page at that shift.
const whole = { name: 'whole', query: { left: '1', top: '1' } }

export const fixtureLayouts = [
  whole,
  { name: 'offset-quarter', query: { top: '0.25' } },
  { name: 'translated-quarter', query: { shift: '0.25' } },
  { name: 'translated-inexact', query: { shift: '0.3' }, engines: ['native'] },
  { name: 'offset-half', query: { top: '0.5', note: '18.5px' } },
  { name: 'canvas-between-pixels', query: { canvasTop: '0.5' } },
  { name: 'canvas-fractional-height', query: { canvasHeight: '461.7' } },
  { name: 'rounded', query: { radius: '12' } },
  { name: 'rounded-dark', query: { radius: '6', border: '#111', fit: '1' } },
  { name: 'shadowed', query: { shadow: '1' }, steps: fixtureSteps.filter(step => step.name === 'plain') },
  // snapDOM writes a block's own background image onto its copy late in a
  // capture, which can replace the highlight drawn there (decisions.md #91).
  { name: 'note-gradient', query: { noteFill: 'linear-gradient(90deg, #fde7c3, #cfe3ff)' }, steps: fixtureSteps.filter(step => step.name === 'plain' || step.name === 'selection') },
  // The Surface among page siblings. list wraps one item of an ordered list:
  // its outside marker paints outside the Surface's box, and a copy of it
  // that the page counts renumbers the items after it. rows wraps one of four
  // rows striped by their position among the list's children, so the scene
  // must draw the row under the same ancestors the page does.
  // styled-id styles the content only by id, name and for (decisions.md #144).
  { name: 'styled-id', query: { styledById: '1' }, steps: fixtureSteps.filter(step => step.name === 'plain') },
  { name: 'list', query: { structure: 'list' }, include: ['#list'], steps: fixtureSteps.filter(step => step.name === 'plain') },
  { name: 'rows', query: { structure: 'rows' }, include: ['#list'], steps: fixtureSteps.filter(step => step.name === 'plain') },
]

// Direct media layouts are `/gpu`-only (`decisions.md #154`).
export const directMediaLayouts = [
  { name: 'direct-img', query: { media: 'img', left: '1', top: '1' }, steps: fixtureSteps.filter(step => step.name === 'plain') },
  { name: 'direct-video', query: { media: 'video', left: '1', top: '1' }, engines: ['snapdom'], steps: fixtureSteps.filter(step => step.name === 'plain') },
]

// A bar that slides forever, captured once or live. Its motion runs through
// the handoff, so only the first frame after each handoff is compared, as in
// the lab scenes below, and the frame after each landing must show the bar
// one frame of travel on (runOn.ts, decisions.md #66). It lifts a second
// time, because a landing can leave the capture copy the next lift shows at
// an old pose.
const motionSteps = [{ name: 'plain', ...motionHandoff }, { name: 'repeat', ...motionHandoff }]
export const motionLayouts = [
  { name: 'motion', query: { motion: '1' }, window: 1, runOn: true, steps: motionSteps },
  { name: 'motion-live', query: { motion: '1', live: '1' }, window: 1, runOn: true, steps: motionSteps },
]

// A plain round trip registers the root page slot before the field gains focus.
// This case starts on a fresh page so the first lift has no prior hold.
export const rootFocusFirst = { ...whole, name: 'focus-first', steps: fixtureSteps.filter(step => step.name === 'focus') }

// An exclusive ElementSurface hides the form on the page and draws its copy.
// A copy draws no selection highlight (decisions.md #91, #124), so the
// selection step compares the scene against the page without one. It holds
// motion still only by copying it once, so the motion layouts do not apply,
// and its placement refuses a transformed ancestor, so the translated ones do
// not either. shadowed draws the form's own shadow, outside its box, through
// the store's pad. The form carries the author's will-change: transform, so
// Chrome paints it at its layout position rounded to the device pixel
// (platform.md #51): offset-quarter rounds it half a device pixel at DPR 2,
// and offset-three-quarter a quarter CSS px on both axes at DPR 1 and 2.
export const elementLayouts = [
  { name: 'whole', query: { left: '1', top: '1' }, steps: fixtureSteps.map(step => step.name === 'selection' ? { ...step, highlight: { ...step.highlight, excepted: true } } : step) },
  { name: 'offset-quarter', query: { top: '0.25' }, steps: fixtureSteps.filter(step => step.name === 'plain' || step.name === 'resize') },
  { name: 'offset-three-quarter', query: { left: '0.75', top: '0.75' }, steps: fixtureSteps.filter(step => step.name === 'plain') },
  { name: 'rounded-dark', query: { radius: '6', border: '#111' }, steps: fixtureSteps.filter(step => step.name === 'plain') },
  { name: 'shadowed', query: { shadow: '1' }, steps: fixtureSteps.filter(step => step.name === 'plain') },
]
