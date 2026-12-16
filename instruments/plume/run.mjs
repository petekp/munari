// Plume gate — native text survives its ink becoming separate particles.
//
// The law: evaporation changes pixels, not the textarea's value or caret.
// Restore must refill the existing grain pool and replay the same ink, and
// smoke already in flight must not move when later typing reflows the text.
// On 2026-08-30 the old 3px quads stretched 22–40 times along their travel,
// producing long threads. This gate measures isolated sprites from the real
// shader, not a JavaScript copy of its motion, and keeps full-cloud images.
// Ownership: the lab owns the scene; this runner owns Chrome and Vite
// processes with zero probe hooks in the app.
// The centered page is measured with short, wrapped, and scrollable native
// text so a fixed-height box cannot pass as intrinsic text layout.
// Framebuffer reads copy the canvas's stored bytes: a WebGPU canvas texture
// through copyTextureToBuffer, the WebGL 2 fallback through readPixels. A
// 2D-canvas readback (canvasPixels.ts) clamps premultiplied channels to alpha
// (204 over alpha 102 read back as 102, measured 2026-10-09, Chrome on
// macOS), which would hide the very halo the alpha clause rejects.

import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { defaultPlumeEffects, PLUME_GROUPS, plumeTuning } from '../../apps/lab/src/scenes/plume/plumeTuning.ts'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { copiesMatch, readPlainLayout } from './plainLayout.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { installReader } from './canvasReader.mjs'
import { artifactDirectory, inFlightCentroid, installCloudProbe, sampleFlight } from './cloudProbe.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const chromePath = findChrome()
const strict = process.env.STRICT_CAPABILITY === '1'
const viewport = { width: 1280, height: 900, deviceScaleFactor: 1 }
const text = 'Small particles rise\ninto the evening air.'
const inputSelector = 'textarea.plume-input'
const panelSelector = '[data-plume-controls]'
const restoreSelector = '[data-plume-restore]'
const clearSelector = '[data-plume-clear]'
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
// Tuning keys that must reach the material's uniform of the same name in
// the values Plume publishes on `window.__plumePool`.
const uniformKeys = [
  'particleSize', 'sizeVariation', 'particleGrowth',
  'particleOpacity', 'particleSoftness', 'lifetimeVariation',
  'rise', 'spread', 'depth', 'turbulence', 'billow',
  'shading', 'depthFog', 'turbulenceSpeed',
  'draftStrength', 'tint', 'sparkAmount',
]
// Non-whitespace grapheme clusters: what character mode must produce one
// anchor and one clock for.
const marks = (value) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)]
  .filter((piece) => !/^\s+$/u.test(piece.segment)).length
const errors = []
let browser
let fallbackBrowser
let server

function requireThat(condition, message) {
  if (!condition) throw new Error(message)
}

function skip(reason) {
  const message = `plume gate SKIPPED: ${reason}`
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : message)
  process.exitCode = strict ? 1 : 0
}

function launch(headless, capture = true) {
  return launchChrome({
    executablePath: chromePath,
    headless,
    args: [
      ...WEBGPU_CHROME_ARGS,
      capture ? '--enable-features=CanvasDrawElement' : '--disable-features=CanvasDrawElement',
      '--ignore-gpu-blocklist',
      '--enable-unsafe-swiftshader',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
  })
}

async function capable(instance) {
  const page = await instance.newPage()
  const supported = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    return context !== null && 'drawElementImage' in context && 'requestPaint' in canvas
  })
  await page.close()
  return supported
}

async function openPage(instance, url) {
  const page = await instance.newPage()
  await page.setViewport(viewport)
  await page.evaluateOnNewDocument(installCloudProbe)
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.location().url?.endsWith('/favicon.ico')) {
      errors.push(message.text())
    }
  })
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector(inputSelector, { visible: true })
  await page.evaluate(() => document.fonts.ready)
  return page
}

function readCloud(page) {
  return page.evaluate(() => {
    const cloud = window.__plumeCloud()
    if (!cloud) return null
    const { releases } = window.__plumeLive()
    return {
      // The pool is allocated once: its first page stands for all of them.
      geometry: cloud.pool.pageMeshes[0].geometry.uuid,
      first: releases.reduce((low, value) => Math.min(low, value), Infinity),
      last: releases.reduce((high, value) => Math.max(high, value), -Infinity),
      count: releases.length,
      clocks: new Set(releases).size,
      time: cloud.values.time.value,
    }
  })
}

// Every word on the page has left for the pool at its current release time.
async function waitForCloud(page) {
  await page.waitForFunction(() => window.__plumeAllReleased(), { timeout: 15_000 })
}

// A Restore retires the smoke in the air and releases every word again.
async function waitForReplay(page, previous, timeout) {
  await page.waitForFunction((previous) => {
    const { releases } = window.__plumeLive()
    return window.__plumeAllReleased() && releases.length > 0 && releases.every((value) => value > previous + 1)
  }, { timeout }, previous)
}

async function restoreAndReplay(page) {
  const before = await readCloud(page)
  await act(page, restoreSelector)
  await waitForReplay(page, before.last, 15_000)
}

async function enterText(page, value) {
  await act(page, clearSelector)
  await page.click(inputSelector)
  await page.keyboard.type(value, { delay: 12 })
  await page.waitForFunction((value) => document.querySelector('textarea.plume-input')?.value === value,
    undefined, value)
}

async function setPanelOpen(page, open) {
  const visible = await page.$eval(panelSelector, (panel) => !panel.hidden)
  if (visible !== open) {
    await page.click(open ? '[data-plume-controls-opener]' : '[data-plume-controls-close]')
  }
  await page.waitForSelector(panelSelector, open ? { visible: true } : { hidden: true })
}

async function act(page, selector) {
  await setPanelOpen(page, true)
  await page.click(selector)
  await setPanelOpen(page, false)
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

async function waitForGone(page) {
  await page.waitForFunction(() => {
    const words = [...document.querySelectorAll('.plume-mirror .plume-word')]
    return words.length > 0 && words.every((word) => word.dataset.phase === 'gone' &&
      Number(getComputedStyle(word).opacity) < 0.001)
  }, { timeout: plumeTuning.holdMs + plumeTuning.durationMs + 5_000 })
}

// Smoke in flight, measured 2026-12-15 on the M2: typing more on the same
// line moved a word's smoke +42 to +44 px, and starting a new line moved it
// -38.9 px, because grains sampled the live capture and took their homes
// from the current anchors. Both frames here are drawn at one particle clock
// and one draft, so only a moved grain home or moved ink can move the
// centroid; a frame copies the canvas bytes as sampleFlight does.
const REFLOW_LIMIT = 1

async function verifyReflow(page) {
  await enterText(page, 'Drift')
  await waitForCloud(page)
  const pinned = await page.evaluate(() => new Promise((resolve) => {
    const { values } = window.__plumeCloud()
    const release = window.__plumeLive().releases.reduce((high, value) => Math.max(high, value), -Infinity)
    const tick = () => {
      if (values.time.value >= release + 0.5) resolve({ time: release + 0.5, draft: values.draft.value.toArray() })
      else requestAnimationFrame(tick)
    }
    tick()
  }))
  const anchorOf = () => page.$eval('.plume-mirror .plume-word', (word) => {
    const rect = word.getBoundingClientRect()
    return { x: rect.x, y: rect.y }
  })
  const settle = () => page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)))
  const start = await inFlightCentroid(page, pinned)
  const startAnchor = await anchorOf()
  await page.keyboard.type(' and more', { delay: 12 })
  await settle()
  const sameLine = await inFlightCentroid(page, pinned)
  const sameLineAnchor = await anchorOf()
  await page.keyboard.type('\nnew line', { delay: 12 })
  await settle()
  const newLine = await inFlightCentroid(page, pinned)
  const newLineAnchor = await anchorOf()
  const moved = (from, to) => Math.hypot(to.x - from.x, to.y - from.y)
  const measured = { start, sameLine, newLine, startAnchor, sameLineAnchor, newLineAnchor }
  const reflowed = start.weight > 0 && moved(startAnchor, sameLineAnchor) > 10 && moved(sameLineAnchor, newLineAnchor) > 10
  if (!reflowed) {
    // What was in the air: a released word with no flight pins the clock at
    // -Infinity, and a flight over an empty atlas copy draws nothing.
    measured.pinnedTime = String(pinned.time)
    measured.air = await page.evaluate(async () => {
      const { pool, values } = window.__plumeCloud()
      const live = window.__plumeLive()
      const opaque = await window.__plumeOpaqueGrains(window.__r3f.gl, pool, live.slots)
      return {
        time: values.time.value,
        flights: pool.flights.map(({ unitId, releaseAt, clock, grains }) => ({ unitId, releaseAt, clock, grains })),
        liveGrains: live.slots.length,
        opaqueGrains: opaque.length,
      }
    })
  }
  requireThat(reflowed, `the edits did not reflow the word in flight: ${JSON.stringify(measured)}`)
  requireThat(moved(start, sameLine) < REFLOW_LIMIT && moved(start, newLine) < REFLOW_LIMIT,
    `smoke in flight moved when the text reflowed: ${JSON.stringify(measured)}`)
  return { sameLine: moved(start, sameLine), newLine: moved(start, newLine) }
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

async function revealControl(page, selector) {
  await setPanelOpen(page, true)
  const group = await page.$eval(selector, (input) => {
    const details = input.closest('details')
    return details && !details.open
      ? [...document.querySelectorAll('.tweak-group')].indexOf(details) + 1
      : 0
  })
  if (group) await page.click(`.tweak-group:nth-child(${group}) > summary`)
}

async function replaceField(page, selector, value) {
  await revealControl(page, selector)
  await page.click(selector)
  await page.keyboard.press('KeyA', { commands: ['SelectAll'] })
  await page.keyboard.type(String(value))
  await page.keyboard.press('Tab')
}

async function setNumber(page, key, value) {
  const control = numberControls.find((control) => control.key === key)
  requireThat(control, `missing numeric schema for ${key}`)
  const displayed = value * (control.displayScale ?? 1)
  await replaceField(page, `[data-plume-number="${key}"]`, displayed)
  await page.waitForFunction(({ key, displayed }) =>
    Math.abs(document.querySelector(`[data-plume-number="${key}"]`).valueAsNumber - displayed) < 1e-6,
  { timeout: 3000 }, { key, displayed })
}

function readTuningState(page) {
  return page.evaluate((uniformKeys) => {
    const cloud = window.__plumeCloud()
    const values = cloud.values
    const style = (selector) => {
      const node = document.querySelector(selector)
      const css = getComputedStyle(node)
      const box = node.getBoundingClientRect()
      return {
        family: css.fontFamily, size: Number.parseFloat(css.fontSize), weight: Number(css.fontWeight),
        leading: Number.parseFloat(css.lineHeight), spacing: Number.parseFloat(css.letterSpacing),
        align: css.textAlign, color: css.color, ink: css.getPropertyValue('--plume-ink').trim(),
        width: box.width, height: box.height,
      }
    }
    const page = getComputedStyle(document.querySelector('.plume-page'))
    return {
      uniforms: Object.fromEntries(uniformKeys.map((key) => [key, values[key]?.value])),
      duration: values.duration.value,
      stagger: values.stagger.value,
      wind: values.draft.value.toArray(),
      particleColor: values.smoke.value.getHexString(),
      sparkColor: values.ember.value.getHexString(),
      geometry: cloud.pool.pageMeshes[0].geometry.uuid,
      ids: [...document.querySelectorAll('.plume-capture [data-munari-anchor]')]
        .map((word) => word.getAttribute('data-munari-anchor')),
      styles: ['textarea.plume-input', '.plume-mirror', '.plume-capture', '.plume-measure'].map(style),
      width: document.querySelector('.plume-work').getBoundingClientRect().width,
      background: page.backgroundColor,
      ghostOpacity: Number(page.getPropertyValue('--plume-ghost-opacity')),
      ghostBlur: Number.parseFloat(page.getPropertyValue('--plume-ghost-blur')),
      time: values.time.value,
    }
  }, uniformKeys)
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
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 120)))
  const first = await readCloud(page)
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 160)))
  const last = await readCloud(page)
  requireThat(first.time === last.time, `${name}: the particle loop did not stop after the ink vanished`)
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

const hexRgb = (hex) => [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16))

function hueOf(rgb) {
  const [red, green, blue] = rgb.map((value) => value / 255)
  const high = Math.max(red, green, blue)
  const low = Math.min(red, green, blue)
  const delta = high - low
  if (delta < 1e-6) return { hue: 0, chroma: 0 }
  const sextant = high === red
    ? ((green - blue) / delta + 6) % 6
    : high === green ? (blue - red) / delta + 2 : (red - green) / delta + 4
  return { hue: sextant * 60, chroma: delta / high }
}

function hueGap(left, right) {
  const gap = Math.abs(left - right) % 360
  return gap > 180 ? 360 - gap : gap
}

/** Alpha-weighted mean of the straight colour behind a premultiplied frame. */
function meanInk(frame) {
  const alpha = frame.sum[3]
  return [0, 1, 2].map((channel) => frame.sum[channel] * 255 / alpha)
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

// Character mode, measured 2026-08-31: one anchor and one clock per
// non-whitespace grapheme, so a word typed over two seconds leaves letter by
// letter. Word mode stamps one clock per word, so the distinct-clock count
// in the live buffer is what separates the two settings.
async function verifyCharacterRelease(page) {
  await revealControl(page, '[data-plume-release-unit]')
  await page.select('[data-plume-release-unit]', 'character')
  await setPanelOpen(page, false)
  await act(page, clearSelector)
  const expected = marks(text)
  await page.click(inputSelector)
  const started = Date.now()
  await page.keyboard.type(text, { delay: 40 })
  const typedMs = Date.now() - started
  await page.waitForFunction((value) => document.querySelector('textarea.plume-input')?.value === value,
    undefined, text)
  await waitForCloud(page)
  await page.waitForFunction((expected) =>
    document.querySelectorAll('.plume-capture [data-munari-anchor]').length === expected,
  { timeout: 6000 }, expected)
  await page.waitForFunction((expected) => new Set(window.__plumeLive().releases).size >= expected * 0.5,
    { timeout: 8000 }, expected)
  const cloud = await readCloud(page)
  const anchors = (await readTuningState(page)).ids.length
  // One getBoundingClientRect per anchor per paint is the cost of the
  // per-character ledger; the number below is what keeps it off the budget.
  const rects = await page.evaluate(() => {
    const spans = [...document.querySelectorAll('.plume-capture [data-munari-anchor]')]
    const samples = []
    for (let pass = 0; pass < 5; pass++) {
      const start = performance.now()
      for (const span of spans) span.getBoundingClientRect()
      samples.push(performance.now() - start)
    }
    return { count: spans.length, ms: samples.sort((left, right) => left - right)[2] }
  })
  const spread = cloud.last - cloud.first
  requireThat(anchors === expected && cloud.clocks >= expected * 0.5,
    `character mode did not give every mark its own anchor and clock: ${JSON.stringify({ expected, anchors, cloud })}`)
  requireThat(spread >= (typedMs - plumeTuning.holdMs) / 1000,
    `character clocks did not follow typing order: ${spread.toFixed(2)}s over ${typedMs}ms of typing`)
  await requirePlainLayout(page, 'character release')
  const frame = await sampleFlight(page, 2, 'character-flight-2s', true)
  requireThat(frame.visible > 150 && frame.alphaViolations === 0 && frame.sprites.length >= 8 &&
    frame.sprites.every((sprite) => Math.max(sprite.width, sprite.height) <= SPRITE_CAP &&
      Math.max(sprite.width, sprite.height) / Math.min(sprite.width, sprite.height) <= 2.5),
  `character-mode sprites failed the puff shape clause: ${JSON.stringify(frame.sprites)}`)
  const before = await readCloud(page)
  await act(page, restoreSelector)
  await waitForReplay(page, before.last, 4000)
  const replay = await readCloud(page)
  requireThat(replay.geometry === before.geometry && replay.count === before.count,
    `Restore did not refill the character pool with the same ink: ${JSON.stringify({ before, replay })}`)
  await revealControl(page, '[data-plume-release-unit]')
  await page.select('[data-plume-release-unit]', 'word')
  await setPanelOpen(page, false)
  return { marks: expected, clocks: cloud.clocks, spread, typedMs, rects }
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
  const characters = await verifyCharacterRelease(page)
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
  if (!chromePath) return skip('no Chrome executable found (set CHROME_PATH)')
  const headless = process.env.HEADED !== '1'
  browser = await launch(headless)
  if (!await capable(browser)) return skip(`Chrome at ${chromePath} has no HTML-in-canvas`)
  server = await createServer({
    root: path.join(repoRoot, 'apps', 'lab'),
    configFile: path.join(repoRoot, 'apps', 'lab', 'vite.config.ts'),
    logLevel: 'warn',
    server: { host: '127.0.0.1', port: 0 },
  })
  await server.listen()
  const url = `http://127.0.0.1:${server.httpServer.address().port}/?scene=plume&framed`
  const page = await openPage(browser, url)
  await page.waitForSelector('.plume-page:not([data-degraded])')
  await waitForCloud(page)
  await installReader(page)
  await verifyPanel(page)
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
  const frames = []
  for (const age of [0.5, 2, 4]) frames.push(await sampleFlight(page, age, `flight-${age}s`, age === 4))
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
      // 2026-08-31: the colour-retention and character-mode sections added
      // about 25s of real typing and flight waits to a 75s run.
      deadline = setTimeout(() => reject(new Error('hard 150s deadline hit')), 150_000)
    }),
  ])
} catch (error) {
  console.error(`plume gate FAILED: ${error.message}`)
  process.exitCode = 1
} finally {
  clearTimeout(deadline)
  await Promise.allSettled([browser?.close(), fallbackBrowser?.close(), server?.close()])
}
