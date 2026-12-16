// Plume gate — native text survives its ink becoming separate particles.
//
// The law: evaporation changes pixels, not the textarea's value or caret.
// Restore must refill the existing grain pool and replay the same ink, and
// smoke already in flight must not move when later typing reflows the text.
// On 2026-08-30 the old 3px quads stretched 22–40 times along their travel,
// producing long threads. This gate measures isolated sprites from the real
// shader, not a JavaScript copy of its motion, and keeps full-cloud images.
// Ownership: the lab owns the scene; this runner owns Chrome and Vite.
// The centered page is measured with short, wrapped, and scrollable native
// text so a fixed-height box cannot pass as intrinsic text layout.
// Framebuffer reads copy the canvas's stored bytes: a WebGPU canvas texture
// through copyTextureToBuffer, the WebGL 2 fallback through readPixels. A
// 2D-canvas readback (canvasPixels.ts) clamps premultiplied channels to alpha
// (204 over alpha 102 read back as 102, measured 2026-10-09, Chrome on
// macOS), which would hide the very halo the alpha clause rejects.

import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { defaultPlumeEffects, PLUME_GROUPS, plumeTuning } from '../../apps/lab/src/scenes/plume/plumeTuning.ts'
import { copiesMatch, readPlainLayout } from './plainLayout.mjs'
import { installReader } from './canvasReader.mjs'
import { artifactDirectory, holdFlights, letGoFlights, readCloud, requireFlightsLive, requireStoppedCloud, sampleFlight, waitForCloud,
  waitForReplay } from './cloudProbe.mjs'
import { hexRgb, hueGap, hueOf, meanInk } from './colour.mjs'
import { verifyComposition } from './compositionCheck.mjs'
import { verifyFocus } from './focusCheck.mjs'
import { verifyReflow } from './reflowCheck.mjs'
import { capable, chromePath, clearSelector, enterText, errors, inputSelector, labUrl, launch, openPage, requireBackend,
  restoreSelector, skip, startLab, strict, text, waitForGone } from './session.mjs'
import { readTuningState, uniformKeys } from './tuningState.mjs'
import { verifyCharacterRelease } from './characterCheck.mjs'
import { act, panelSelector, replaceField, revealControl, setNumber, setPanelOpen } from './panelDriver.mjs'

const effects = [
  { label: 'Updraft', uniform: 'wisps' },
  { label: 'Ghost ink', attribute: 'data-afterglow' },
  { label: 'Sparks', uniform: 'embers' },
  { label: 'Draft', uniform: 'draftOn' },
]
// Longest edge one isolated puff may cover. Raised from 8px on 2026-08-31:
// smoke puffs expand as they thin, and 16 real sprites at 4s now top out at
// 27px against 5px for the old dots. The cap sits a third above that
// measurement, which is the same headroom the 8px clause carried. The aspect
// clause beside it is unchanged and is still the anti-thread clause: a
// stretched grain fails it at any diameter.
const SPRITE_CAP = 36
const numberControls = PLUME_GROUPS.flatMap((group) => group.controls)
const colorControls = PLUME_GROUPS.flatMap((group) => group.colors ?? [])
let browser
let fallbackBrowser
let server

function requireThat(condition, message) {
  if (!condition) throw new Error(message)
}

async function restoreAndReplay(page) {
  const before = await readCloud(page)
  await act(page, restoreSelector)
  await waitForReplay(page, before.last, 15_000)
}

async function capturePage(page, name) {
  if (!artifactDirectory) return
  await mkdir(artifactDirectory, { recursive: true })
  await page.screenshot({ path: path.join(artifactDirectory, `${name}-page.png`) })
}

async function captureHeld(page, name) {
  await act(page, restoreSelector)
  await page.waitForFunction(() => {
    const words = [...document.querySelectorAll('.plume-mirror .plume-word')]
    return words.length > 0 && words.every((word) => word.dataset.phase === 'held' &&
      Number(getComputedStyle(word).opacity) > 0.99)
  }, { timeout: 3000 })
  await capturePage(page, name)
}

async function requirePlainLayout(page, label, captured = true) {
  const layout = await readPlainLayout(page, captured)
  requireThat(layout.centerError <= 1 && layout.x >= 0 && layout.y >= 0 &&
    layout.x + layout.workWidth <= layout.width + 1 &&
    layout.y + layout.workHeight <= layout.height + 1 && !layout.pageOverflow,
  `${label}: text area is not centered within the viewport: ${JSON.stringify(layout)}`)
  const authoredBackground = `rgb(${hexRgb(plumeTuning.backgroundColor).join(', ')})`
  requireThat(layout.background === authoredBackground && layout.backgroundImage === 'none' &&
    layout.sheetBackground === 'rgba(0, 0, 0, 0)' && layout.sheetImage === 'none' &&
    layout.border.every((width) => width === '0px') && layout.shadow === 'none' &&
    layout.oldChrome === 0 && !layout.open && layout.measureHidden,
  `${label}: the quiet page regained visible chrome: ${JSON.stringify(layout)}`)
  requireThat(copiesMatch(layout, captured),
  `${label}: native, mirror, and capture typography diverged: ${JSON.stringify(layout)}`)
  return layout
}

async function verifyPanel(page) {
  requireThat(await page.$eval(panelSelector, (panel) => panel.hidden), 'Plume controls must start closed')
  await setPanelOpen(page, true)
  requireThat(await page.$eval('[data-plume-controls-close]', (button) => document.activeElement === button),
    'opening controls did not move focus into the panel')
  await capturePage(page, 'controls')
  await setPanelOpen(page, false)
  requireThat(await page.$eval('[data-plume-controls-opener]', (button) => document.activeElement === button),
    'closing controls did not return focus to the opener')
  await setPanelOpen(page, true)
  await page.keyboard.press('Escape')
  await page.waitForSelector(panelSelector, { hidden: true })
  requireThat(await page.$eval('[data-plume-controls-opener]', (button) => document.activeElement === button),
    'Escape did not close controls and restore focus')
}

async function verifyIntrinsicSize(page, captured = true) {
  await enterText(page, 'Breathe.')
  if (captured) await waitForCloud(page)
  const short = await requirePlainLayout(page, 'one line', captured)
  await enterText(page, 'One quiet line.\nThen another.\nLet both drift.')
  if (captured) await waitForCloud(page)
  const multiple = await requirePlainLayout(page, 'three lines', captured)
  requireThat(multiple.workHeight > short.workHeight + Number.parseFloat(short.input.leading),
    `the intrinsic field did not grow with lines: ${short.workHeight} → ${multiple.workHeight}`)
  const long = Array.from({ length: 24 }, (_, index) => `Line ${index + 1}`).join('\n')
  await enterText(page, long)
  await requireNativeText(page, long)
  await page.waitForFunction(() => {
    const input = document.querySelector('textarea.plume-input')
    return input.scrollTop > 20 && input.scrollHeight > input.clientHeight
  }, { timeout: 5000 })
  const overflow = await requirePlainLayout(page, 'long native text', captured)
  requireThat(overflow.workHeight <= overflow.height * 0.7 + 2,
    `long text exceeded the 70vh cap: ${JSON.stringify(overflow)}`)
  await page.mouse.move(overflow.x + overflow.workWidth / 2, overflow.y + overflow.workHeight / 2)
  await page.mouse.wheel({ deltaY: -300 })
  await page.waitForFunction(({ previous, captured }) => {
    const input = document.querySelector('textarea.plume-input')
    const offset = (selector) => {
      const element = document.querySelector(selector)
      return element ? new DOMMatrixReadOnly(getComputedStyle(element).transform).m42 : null
    }
    return input.scrollTop < previous - 20 &&
      Math.abs(offset('.plume-mirror .plume-copy__flow') + input.scrollTop) < 1 &&
      (!captured || Math.abs(offset('.plume-capture .plume-copy__flow') + input.scrollTop) < 1)
  }, { timeout: 5000 }, { previous: overflow.scrollTop, captured })
  await requireNativeText(page, long)
  const scrolled = await requirePlainLayout(page, 'native scrolling', captured)
  requireThat(scrolled.pageScroll === 0, 'native scrolling moved the page instead of the writing field')
  await enterText(page, 'Breathe.')
  if (captured) await waitForCloud(page)
  const shrunk = await requirePlainLayout(page, 'short again', captured)
  requireThat(Math.abs(shrunk.workHeight - short.workHeight) <= 1 && shrunk.scrollTop === 0 &&
    shrunk.mirrorOffset === 0 && (!captured || shrunk.captureOffset === 0),
  `the field kept its old height or scroll after Clear: ${JSON.stringify(shrunk)}`)
  return { short: short.workHeight, multiple: multiple.workHeight, long: overflow.workHeight, scroll: scrolled.scrollTop }
}

async function putCaretAtEnd(page) {
  await page.click(inputSelector)
  const modifier = await page.evaluate(() => navigator.platform.includes('Mac') ? 'Meta' : 'Control')
  await page.keyboard.down(modifier)
  // Headless macOS does not always translate synthetic Cmd+A through its
  // platform shortcut map. This is Chromium's native editor command, not
  // a selection mutation on the application node.
  await page.keyboard.press('KeyA', { commands: ['SelectAll'] })
  await page.keyboard.up(modifier)
  await page.keyboard.press('ArrowRight')
  requireThat(await page.$eval(inputSelector, (input) => document.activeElement === input &&
    input.selectionStart === input.value.length && input.selectionEnd === input.value.length),
  'native Select All and Arrow Right did not put the caret at the end')
}

async function requireNativeText(page, value, focused = true) {
  const native = await page.$eval(inputSelector, (input) => ({
    value: input.value,
    start: input.selectionStart,
    end: input.selectionEnd,
    focused: document.activeElement === input,
    count: document.querySelectorAll('textarea.plume-input').length,
    underCanvas: input.closest('canvas') !== null,
  }))
  requireThat(native.value === value && native.count === 1 && !native.underCanvas,
    `the native textarea changed ownership or value: ${JSON.stringify(native)}`)
  if (focused) requireThat(native.focused && native.start === value.length && native.end === value.length,
    `evaporation moved the native caret: ${JSON.stringify(native)}`)
  return native
}

async function verifyEffects(page) {
  await setPanelOpen(page, true)
  const labels = await page.$$eval('[data-plume-effect]', (items) => items.map((item) => item.closest('label').textContent.trim()))
  requireThat(labels.join('|') === effects.map((effect) => effect.label).join('|'),
    `unexpected effect controls: ${labels.join(', ')}`)
  for (const [index, effect] of effects.entries()) {
    const selector = `.plume-effects label:nth-of-type(${index + 1})`
    for (const enabled of [false, true]) {
      await page.click(selector)
      await page.waitForFunction(({ index, effect, enabled }) => {
        const input = document.querySelectorAll('[data-plume-effect]')[index]
        if (input?.checked !== enabled) return false
        if (effect.attribute) return document.querySelector('.plume-page').hasAttribute(effect.attribute) === enabled
        return window.__plumeCloud()?.values[effect.uniform]?.value === Number(enabled)
      }, { timeout: 3000 }, { index, effect, enabled })
    }
  }
  await setPanelOpen(page, false)
  return labels
}

async function requireTuningDefaults(page) {
  const values = await page.evaluate(() => ({
    numbers: [...document.querySelectorAll('[data-plume-number]')].map((input) => ({
      key: input.dataset.plumeNumber, value: input.valueAsNumber, min: Number(input.min), max: Number(input.max),
    })),
    colors: [...document.querySelectorAll('[data-plume-color]')].map((input) => ({ key: input.dataset.plumeColor, value: input.value })),
    ranges: document.querySelectorAll('[data-plume-range]').length,
    font: document.querySelector('[data-plume-font]').value,
    releaseUnit: document.querySelector('[data-plume-release-unit]').value,
  }))
  requireThat(values.numbers.length === numberControls.length && values.ranges === numberControls.length &&
    values.colors.length === colorControls.length && values.font === plumeTuning.fontFamily &&
    values.releaseUnit === plumeTuning.releaseUnit,
  `the panel is missing tuning fields: ${JSON.stringify(values)}`)
  for (const control of numberControls) {
    const field = values.numbers.find((field) => field.key === control.key)
    const scale = control.displayScale ?? 1
    requireThat(field && Math.abs(field.value - plumeTuning[control.key] * scale) < 1e-6 &&
      field.min === control.min * scale && field.max === control.max * scale,
    `${control.key}: panel default or limits differ from authored tuning: ${JSON.stringify(field)}`)
  }
  for (const control of colorControls) requireThat(values.colors.find((field) => field.key === control.key)?.value === plumeTuning[control.key],
    `${control.key}: wrong color default`)
  await page.waitForFunction(({ keys, tuning }) => {
    const values = window.__plumeCloud()?.values
    return values && keys.every((key) => Math.abs(values[key]?.value - tuning[key]) < 1e-6)
  }, { timeout: 3000 }, { keys: uniformKeys, tuning: plumeTuning })
  const scene = await readTuningState(page)
  for (const key of uniformKeys) requireThat(Math.abs(scene.uniforms[key] - plumeTuning[key]) < 1e-6,
    `${key}: the authored default never reached the shader`)
}

async function samplePointerResponse(page, damping) {
  await setNumber(page, 'draftDamping', damping)
  await setPanelOpen(page, false)
  const target = await page.$eval(inputSelector, (input) => {
    const rect = input.getBoundingClientRect()
    return { x: rect.left + rect.width * 0.1, y: rect.top + rect.height / 2 }
  })
  const before = await readTuningState(page)
  await page.mouse.move(target.x, target.y)
  const after = await page.evaluate(() => new Promise((resolve) => {
    const start = performance.now()
    const sample = () => {
      if (performance.now() - start < 240) return requestAnimationFrame(sample)
      const wind = window.__plumeCloud().values.draft.value.x
      resolve({ wind, elapsed: (performance.now() - start) / 1000 })
    }
    requestAnimationFrame(sample)
  }))
  const initialError = Math.abs(before.wind[0] + 0.8)
  requireThat(initialError > 0.15, `pointer response had no displacement to measure at ${damping}/s`)
  return { damping, remaining: Math.abs(after.wind + 0.8) / initialError, elapsed: after.elapsed }
}

async function requireExpiredCloud(page, duration, name) {
  await waitForGone(page)
  const frame = await sampleFlight(page, duration, name)
  requireThat(frame.visible === 0 && frame.alphaViolations === 0,
    `${name}: particles survived the timeline: ${JSON.stringify(frame)}`)
  await requireStoppedCloud(page, name)
}

async function verifyTypeTuning(page) {
  const original = await readTuningState(page)
  for (const [key, value] of [['typeScale', 1.25], ['fontWeight', 700], ['lineHeight', 1.4], ['letterSpacing', 0.015], ['textWidth', 720]]) {
    await setNumber(page, key, value)
  }
  await revealControl(page, '[data-plume-font]')
  await page.select('[data-plume-font]', 'serif')
  await setPanelOpen(page, false)
  await page.evaluate(() => document.fonts.ready)
  await waitForCloud(page)
  const type = await readTuningState(page)
  const native = type.styles[0]
  const typeMetrics = ({ color: _color, ink: _ink, ...metrics }) => metrics
  requireThat(type.ids.length === original.ids.length && type.ids.every((id) => !original.ids.includes(id)) &&
    Math.abs(native.size - original.styles[0].size * 1.25) < 0.2 && native.weight === 700 &&
    Math.abs(native.leading / native.size - 1.4) < 0.01 && Math.abs(native.spacing / native.size - 0.015) < 0.001 &&
    native.family !== original.styles[0].family && Math.abs(type.width - 720) < 1 &&
    type.styles.every((copy) => JSON.stringify(typeMetrics(copy)) === JSON.stringify(typeMetrics(native))),
  `type controls did not reach every copy with fresh anchors: ${JSON.stringify(type)}`)
  await requireNativeText(page, text, false)
}

async function verifyParticleTuning(page) {
  for (const [key, value] of [['particleSize', 4], ['sizeVariation', 0], ['particleGrowth', 1]]) await setNumber(page, key, value)
  await act(page, restoreSelector)
  await waitForCloud(page)
  const fine = await readCloud(page)
  const fineFrame = await sampleFlight(page, 2, 'tuning-pitch-2', true)
  const fineIds = (await readTuningState(page)).ids
  await setNumber(page, 'pitch', 6)
  await setPanelOpen(page, false)
  await waitForCloud(page)
  const coarse = await readCloud(page)
  const coarseState = await readTuningState(page)
  requireThat(coarse.geometry === fine.geometry && coarse.count < fine.count * 0.4 && coarse.last > fine.last &&
    coarseState.ids.join('|') === fineIds.join('|') && coarseState.uniforms.particleSize === 4,
  `spacing did not replay fewer grains into the same pool: ${JSON.stringify({ fine, coarse, coarseState })}`)
  // Both sizes are drawn from this one flight, and the pointer moves its
  // draft: the scene draws, and so moves the draft, only while smoke is up.
  await holdFlights(page)
  try {
    const coarseFrame = await sampleFlight(page, 2, 'tuning-pitch-6', true)
    const diameter = (frame) => frame.sprites.reduce((sum, sprite) => sum + (sprite.width + sprite.height) / 2, 0) / frame.sprites.length
    requireThat(fineFrame.sprites.length >= 8 && coarseFrame.sprites.length >= 8 &&
      Math.abs(diameter(fineFrame) - diameter(coarseFrame)) < 0.75,
    `particle diameter still depends on grid spacing: ${JSON.stringify({ fine: fineFrame.sprites, coarse: coarseFrame.sprites,
      otherGrains: [fineFrame.otherGrains, coarseFrame.otherGrains] })}`)
    await setNumber(page, 'particleSize', 6)
    await setPanelOpen(page, false)
    const bigger = await sampleFlight(page, 2, 'tuning-size-6', true)
    requireThat((await readCloud(page)).geometry === coarse.geometry && diameter(bigger) > diameter(coarseFrame) + 1.25,
      'particle size did not enlarge the existing GPU sprites')

    await setNumber(page, 'draftStrength', 2.5)
    const slow = await samplePointerResponse(page, 0.5)
    const fast = await samplePointerResponse(page, 20)
    requireThat(slow.remaining > 0.65 && fast.remaining < 0.15 &&
      (await readTuningState(page)).uniforms.draftStrength === 2.5,
    `pointer strength or response did not reach the live cloud: ${JSON.stringify({ slow, fast })}`)
    return { fine: diameter(fineFrame), coarse: diameter(coarseFrame), bigger: diameter(bigger), slow, fast }
  } finally {
    await letGoFlights(page)
  }
}

async function verifyAppearanceTuning(page) {
  const colors = { inkColor: '#244f62', backgroundColor: '#e8d5c4', particleColor: '#2f6e83', sparkColor: '#d54732' }
  for (const [key, value] of Object.entries(colors)) await replaceField(page, `[data-plume-color-hex="${key}"]`, value)
  for (const [key, value] of [['particleOpacity', 0.63], ['sparkAmount', 0.125], ['ghostOpacity', 0.23], ['ghostBlur', 3.2], ['holdMs', 1300]]) {
    await setNumber(page, key, value)
  }
  await setPanelOpen(page, false)
  await waitForCloud(page)
  const colored = await readTuningState(page)
  requireThat(colored.background === 'rgb(232, 213, 196)' && colored.styles.every((copy) => copy.ink === '#244f62') &&
    colored.styles.slice(1).every((copy) => copy.color === 'rgb(36, 79, 98)') &&
    colored.particleColor === '2f6e83' && colored.sparkColor === 'd54732' &&
    colored.uniforms.particleOpacity === 0.63 && colored.uniforms.sparkAmount === 0.125 &&
    colored.ghostOpacity === 0.23 && colored.ghostBlur === 3.2,
  `color and ghost fields did not reach page/capture/shader: ${JSON.stringify(colored)}`)
}

async function verifyCopiedTuning(page, url) {
  await browser.defaultBrowserContext().overridePermissions(new URL(url).origin,
    ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write'])
  await setPanelOpen(page, true)
  await page.evaluate(() => navigator.clipboard.writeText('plume-gate-empty'))
  await page.click('[data-tweak-copy]')
  await page.waitForFunction(() => document.querySelector('.tweak-panel-feedback')?.textContent === 'Copied',
    { timeout: 3000 })
  // The panel copies a bare TS object literal, not JSON — evaluating it in
  // the page context turns it back into an object without a JSON.parse
  // that would reject the unquoted keys.
  const copied = await page.evaluate(async () => {
    const text = await navigator.clipboard.readText()
    return new Function('return ' + text)()
  })
  requireThat(copied.holdMs === 1300 && copied.particleOpacity === 0.63 &&
    copied.sparkAmount === 0.125 && copied.ghostOpacity === 0.23 &&
    copied.pitch === 6 && copied.fontFamily === 'serif' &&
    copied.releaseUnit === 'character' &&
    Object.keys(copied).length === Object.keys(plumeTuning).length,
  `Copy text changed stored units or dropped fields: ${JSON.stringify(copied)}`)
  await capturePage(page, 'tuned-controls')
}

async function verifyShortTimingAndReset(page) {
  const timingIds = (await readTuningState(page)).ids
  for (const [key, value] of [['holdMs', 100], ['durationMs', 600], ['staggerMs', 1800]]) {
    await setNumber(page, key, value)
  }
  await act(page, restoreSelector)
  const timing = await readTuningState(page)
  requireThat(timing.duration === 0.6 && timing.stagger === 1.8 && timing.ids.join('|') === timingIds.join('|'),
    `timing changes lost word identity or stored units: ${JSON.stringify(timing)}`)
  await requireExpiredCloud(page, 0.6, 'minimum-lifetime')
  await setPanelOpen(page, true)
  await page.click('.plume-effects label:nth-of-type(1)')
  await act(page, '[data-plume-reset]')
  await waitForCloud(page)
  await requireTuningDefaults(page)
  await requireNativeText(page, text, false)
  await requirePlainLayout(page, 'reset tuning')
  const restoredEffects = await page.$$eval('[data-plume-effect]', (inputs) => inputs.map((input) => input.checked))
  requireThat(restoredEffects.length === Object.keys(defaultPlumeEffects).length &&
    restoredEffects.every((value, index) => value === Object.values(defaultPlumeEffects)[index]),
    'Reset all did not restore the effect switches')
}

// Colour retention, measured 2026-08-31: a sprite's base colour is the
// captured texel's own, recovered by unpremultiplying, not a swatch. Purple
// ink with tint at 0 must arrive as purple smoke and stay far from the
// particle swatch's hue; at 100% it must arrive as the swatch. The page
// colour stays a near-neutral so depth fog cannot supply the hue.
async function verifyColorRetention(page) {
  const ink = '#6a2a7a'
  const swatch = '#d8641f'
  // A neutral stand-in for the duration of this section only — the authored
  // wisteria ground comes back below so the plain-layout pin holds after.
  for (const [key, value] of [['inkColor', ink], ['particleColor', swatch], ['backgroundColor', '#e7ecee']]) {
    await replaceField(page, `[data-plume-color-hex="${key}"]`, value)
  }
  await setNumber(page, 'sparkAmount', 0)
  await setPanelOpen(page, false)
  await waitForCloud(page)
  // Smoke keeps the ink it left with, so each sample waits until only the
  // replay, released after the new ink, is in the air.
  await restoreAndReplay(page)
  const kept = hueOf(meanInk(await sampleFlight(page, 1, 'color-kept')))
  await setNumber(page, 'tint', 1)
  await restoreAndReplay(page)
  const tinted = hueOf(meanInk(await sampleFlight(page, 1, 'color-tinted')))
  const inkHue = hueOf(hexRgb(ink)).hue
  const swatchHue = hueOf(hexRgb(swatch)).hue
  const measured = { kept, tinted, inkHue, swatchHue }
  requireThat(kept.chroma > 0.12 && hueGap(kept.hue, inkHue) <= 20 && hueGap(kept.hue, swatchHue) > 60,
    `particles lost the captured ink colour: ${JSON.stringify(measured)}`)
  requireThat(tinted.chroma > 0.12 && hueGap(tinted.hue, swatchHue) <= 20,
    `full tint did not reach the particle swatch: ${JSON.stringify(measured)}`)
  await setNumber(page, 'tint', 0)
  await replaceField(page, '[data-plume-color-hex="backgroundColor"]', plumeTuning.backgroundColor)
  await setPanelOpen(page, false)
  return { kept: kept.hue, tinted: tinted.hue, ink: inkHue, swatch: swatchHue }
}

async function verifyTuning(page, url) {
  await enterText(page, text)
  await waitForCloud(page)
  await requireTuningDefaults(page)
  await verifyTypeTuning(page)
  const particles = await verifyParticleTuning(page)
  await verifyAppearanceTuning(page)
  await verifyCopiedTuning(page, url)
  await verifyShortTimingAndReset(page)
  const color = await verifyColorRetention(page)
  const characters = await verifyCharacterRelease(page,
    { text, inputSelector, clearSelector, restoreSelector, spriteCap: SPRITE_CAP, requirePlainLayout })
  // Two selects sit beside the numbers and colors: typeface and release unit.
  return { fields: numberControls.length + colorControls.length + 2, ...particles, color, characters }
}

async function verifyMobile(instance, url) {
  const page = await openPage(instance, url)
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 })
  await page.waitForSelector('.plume-page:not([data-degraded])')
  await waitForCloud(page)
  await installReader(page)
  await verifyPanel(page)
  const intrinsic = await verifyIntrinsicSize(page)
  await enterText(page, 'Small particles\nbecome air.')
  await waitForCloud(page)
  const layout = await requirePlainLayout(page, '390px mobile')
  await captureHeld(page, 'mobile-held')
  await waitForCloud(page)
  const frame = await sampleFlight(page, 2, 'mobile-flight-2s')
  requireThat(frame.visible > 150 && frame.alphaViolations === 0,
    `mobile ink did not become visible premultiplied particles: ${JSON.stringify(frame)}`)
  await putCaretAtEnd(page)
  await requireNativeText(page, 'Small particles\nbecome air.')
  await page.close()
  return { width: layout.width, centerError: layout.centerError, pixels: frame.visible, intrinsic }
}

async function verifyFallback(url, headless) {
  fallbackBrowser = await launch(headless, false)
  if (await capable(fallbackBrowser)) {
    if (strict) throw new Error('no-flag fallback untested: Chrome exposes HTML-in-canvas')
    console.warn('plume no-flag SKIPPED: Chrome already has HTML-in-canvas')
    return false
  }
  const page = await openPage(fallbackBrowser, `${url}&capture=none`)
  await page.waitForSelector('.plume-page[data-degraded]')
  await verifyPanel(page)
  await verifyIntrinsicSize(page, false)
  await enterText(page, text)
  await requirePlainLayout(page, 'no-flag fallback', false)
  await captureHeld(page, 'fallback-held')
  await putCaretAtEnd(page)
  await requireNativeText(page, text)
  requireThat(await page.$('.plume-canvas') === null, 'no-flag route mounted a GPU overlay')
  await page.waitForFunction(() => {
    const words = [...document.querySelectorAll('.plume-mirror .plume-word')]
    return words.length > 0 && words.every((word) =>
      word.dataset.phase !== 'held' && Number(getComputedStyle(word).opacity) < 0.001)
  },
  { timeout: plumeTuning.holdMs + 3000 })
  await requireNativeText(page, text)
  await act(page, restoreSelector)
  await page.waitForSelector('.plume-mirror .plume-word[data-phase="held"]')
  await act(page, clearSelector)
  await requireNativeText(page, '', false)
  requireThat(await page.$('.plume-mirror .plume-word') === null, 'Clear left visible fallback ink')
  await page.close()
  return true
}

async function run() {
  if (!chromePath) return skip('plume gate', 'no Chrome executable found (set CHROME_PATH)')
  const headless = process.env.HEADED !== '1'
  browser = await launch(headless)
  if (!await capable(browser)) return skip('plume gate', `Chrome at ${chromePath} has no HTML-in-canvas`)
  server = await startLab()
  const url = labUrl(server)
  const page = await openPage(browser, url)
  await page.waitForSelector('.plume-page:not([data-degraded])')
  await requireBackend(page)
  await waitForCloud(page)
  await installReader(page)
  await verifyPanel(page)
  await enterText(page, 'Drift')
  await waitForCloud(page)
  const reflow = await verifyReflow(page)
  const intrinsic = await verifyIntrinsicSize(page)
  await enterText(page, text)
  await waitForCloud(page)
  const layout = await requirePlainLayout(page, 'desktop')
  await captureHeld(page, 'held')
  await putCaretAtEnd(page)
  await requireNativeText(page, text)

  await waitForCloud(page)
  const before = await readCloud(page)
  await requireFlightsLive(page)
  const frames = []
  await holdFlights(page)
  try {
    for (const age of [0.5, 2, 4]) frames.push(await sampleFlight(page, age, `flight-${age}s`, age === 4))
  } finally {
    await letGoFlights(page)
  }
  requireThat(frames.every((frame) => frame.visible > 150 && frame.width > 80 && frame.height > 35),
    `the live ink did not become a visible cloud: ${JSON.stringify(frames)}`)
  const sprites = frames.at(-1).sprites
  requireThat(sprites.length >= 8 && sprites.every((sprite) =>
    Math.max(sprite.width, sprite.height) <= SPRITE_CAP &&
    Math.max(sprite.width, sprite.height) / Math.min(sprite.width, sprite.height) <= 2.5),
  `particles still read as stretched threads: ${JSON.stringify(sprites)}`)
  // Both the captured ink and the two authored tints are bounded colors.
  // Encoding premultiplied linear RGB before its coverage fade used to
  // lift edge channels above alpha and draw a pale halo over the page.
  requireThat(frames.every((frame) => frame.alphaViolations === 0) &&
    sprites.every((sprite) => sprite.alphaViolations === 0),
  `particle tint broke premultiplied alpha: ${JSON.stringify(frames)}`)
  const labels = await verifyEffects(page)
  await putCaretAtEnd(page)
  await waitForGone(page)
  await requireNativeText(page, text)
  const gone = await sampleFlight(page, plumeTuning.durationMs / 1000, 'gone')
  requireThat(gone.visible === 0, `finished ink left ${gone.visible} canvas pixels`)

  await act(page, restoreSelector)
  await waitForReplay(page, before.last, 3000)
  const replay = await readCloud(page)
  requireThat(replay.geometry === before.geometry && replay.count === before.count,
    `Restore did not refill the same pool with the same ink: ${JSON.stringify({ before, replay })}`)
  const replayFrame = await sampleFlight(page, 0.5, 'replay')
  requireThat(replayFrame.visible > 150, 'Restore changed clocks but did not visibly replay ink')
  await act(page, clearSelector)
  await requireNativeText(page, '', false)
  requireThat(await page.$('.plume-mirror .plume-word') === null, 'Clear left words in the mirror')
  await page.waitForFunction(() => window.__plumeCloud().pool.pageMeshes.every((mesh) =>
    mesh.geometry.getAttribute('aRelease').array.every((value) => value >= 1e8)), { timeout: 3000 })
  const tuning = await verifyTuning(page, url)
  await page.close()
  const mobile = await verifyMobile(browser, url)
  const focus = await verifyFocus(browser, url, openPage, inputSelector)
  const composition = await verifyComposition(browser, url, openPage, inputSelector)
  const fallback = await verifyFallback(url, headless)
  requireThat(errors.length === 0, `browser errors: ${errors.join('\n')}`)
  console.log(`plume gate ${fallback ? 'PASSED' : 'PARTIAL'}: ${frames.map((frame) => `${frame.age.toFixed(2)}s ${frame.visible}px`).join(', ')}; ` +
    `${sprites.length} isolated round sprites, longest edge ${Math.max(...sprites.map((sprite) => Math.max(sprite.width, sprite.height)))}px, valid premultiplied alpha; ` +
    `smoke in flight moved ${reflow.sameLine.toFixed(2)}px on a same-line edit and ${reflow.newLine.toFixed(2)}px on a new line; ` +
    `native value and caret retained; same-pool Restore ${before.last.toFixed(2)} → ${replay.last.toFixed(2)}s; ` +
    `${labels.join(', ')} controls; Clear; ` +
    `plain centered desktop (${layout.centerError.toFixed(2)}px) and ${mobile.width}px mobile (${mobile.centerError.toFixed(2)}px); ` +
    `intrinsic height ${intrinsic.short.toFixed(1)} → ${intrinsic.multiple.toFixed(1)} → ${intrinsic.long.toFixed(1)}px; ` +
    `native scroll ${intrinsic.scroll.toFixed(1)}px, mobile ${mobile.intrinsic.scroll.toFixed(1)}px; ` +
    `${focus}; ${composition}; ` +
    `${tuning.fields} tuning fields; particle spacing ${tuning.fine.toFixed(2)} → ${tuning.coarse.toFixed(2)}px, size ${tuning.bigger.toFixed(2)}px; ` +
    `pointer remainder ${tuning.slow.remaining.toFixed(2)} → ${tuning.fast.remaining.toFixed(2)}; short lifetime/Copy JSON/reset; ` +
    `ink hue ${tuning.color.ink.toFixed(0)}° kept at ${tuning.color.kept.toFixed(0)}°, tinted to ${tuning.color.tinted.toFixed(0)}° toward ${tuning.color.swatch.toFixed(0)}°; ` +
    `${tuning.characters.marks} character anchors, ${tuning.characters.clocks} clocks over ${tuning.characters.spread.toFixed(2)}s of ${(tuning.characters.typedMs / 1000).toFixed(2)}s typing, ` +
    `${tuning.characters.rects.count} anchor rects in ${tuning.characters.rects.ms.toFixed(2)}ms; ` +
    `no-flag ${fallback ? 'passed' : 'skipped'}`)
}

let deadline
try {
  await Promise.race([
    run(),
    new Promise((_, reject) => {
      // 2026-08-31: colour and character clauses made a 75s run 100s.
      deadline = setTimeout(() => reject(new Error('hard 150s deadline hit')), 150_000)
    }),
  ])
} catch (error) {
  console.error(`plume gate FAILED: ${error.stack ?? error.message}`)
  process.exitCode = 1
} finally {
  clearTimeout(deadline)
  await Promise.allSettled([browser?.close(), fallbackBrowser?.close(), server?.close()])
}
