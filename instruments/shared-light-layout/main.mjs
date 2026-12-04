import { captureEngine, getGpuHostStats, paintStats, requestGpuFrame } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import { createElement } from 'react'
import { SettingsForm, ProductCard } from '../../apps/lab/src/scenes/finish-demo/FinishDemoContexts'
import '@petepetrash/munari/style.css'
import { createWorkspace } from './workspace.tsx'
import { checkMaterialSweep, sampleLightPositions } from './materialSweep.ts'
import { observeWork, workDelta } from './observe.mjs'
import { readLayout, visibleParts } from './pixels.mjs'
import { afterEachRender } from '../canvasPixels'

const params = new URLSearchParams(location.search)
enableSnapdomCapture({ always: params.get('engine') === 'snapdom' })
const studio = createWorkspace(document.getElementById('root'), {
  settings: createElement(SettingsForm),
  recorder: createElement(ProductCard),
})
const rig = params.get('rig') ?? 'softbox'
if (rig !== 'softbox' && rig !== 'point') throw Error('Unknown material light')
if (rig === 'point') studio.key.set({ size: undefined })
const meter = observeWork()
const message = document.getElementById('message')
const lamp = document.getElementById('lamp')
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const trip = crypto.randomUUID()
const start = performance.now()
const result = {
  trip,
  seq: 0,
  finished: false,
  browser: navigator.userAgent,
  engine: captureEngine().name,
  context: {
    width: innerWidth,
    height: innerHeight,
    dpr: devicePixelRatio,
    secure: isSecureContext,
    canvasScrollHost: params.get('canvas') === 'stationary' ? 'outside' : 'inside',
    gpu: Boolean(navigator.gpu),
  },
  timings: [],
  views: {},
  events: [],
  failures: [],
}
let current
let wake
function say(step, text) {
  message.dataset.step = step
  message.textContent = text
}
function point(x, y) {
  const r = document.getElementById('studio-scroll').getBoundingClientRect()
  studio.key.set({ x: r.left + r.width * x, y: r.top + r.height * y })
  if (!lamp.disabled) lamp.value = String(Math.round(((x - 0.08) * 100) / 0.84))
}
lamp.addEventListener('input', () => {
  const u = lamp.valueAsNumber / 100
  point(0.08 + 0.84 * u, 0.18 + 0.64 * u)
})
document.addEventListener('visibilitychange', () =>
  result.events.push({ name: document.visibilityState, at: performance.now() }),
)

async function save(name, finished = false) {
  const seq = ++result.seq
  const body = JSON.stringify({ ...result, seq, name, finished })
  const r = await fetch('./result', { method: 'POST', headers: { 'content-type': 'application/json' }, body })
  if (!r.ok) throw Error('Failed to save ' + name + ' (' + r.status + ')')
  if (result.seq === seq) Object.assign(result, { name, finished })
}
async function until(test, why, limit = 26000) {
  const deadline = performance.now() + limit
  while (!test()) {
    if (performance.now() > deadline) throw Error(why)
    await frame()
  }
}
function list() {
  return document.getElementById('studio-scroll')
}
function workspaceCanvas() {
  const scroll = list()
  return scroll?.querySelector(':scope > div > canvas') ?? scroll?.parentElement?.querySelector(':scope > canvas')
}
function ready(session) {
  const scroll = list()
  if (!scroll || session.live.size !== 17) return false
  if (session.mode === 'native') return true
  const visible = visibleParts(scroll)
  return (
    session.renderer &&
    !session.renderer.isFallbackAdapter &&
    visible.length > 0 &&
    visible.every((x) => session.accepted.has(x.id))
  )
}
async function settle(session) {
  const deadline = performance.now() + 3500
  let stable = performance.now()
  let previous = ''
  while (performance.now() < deadline) {
    const state = meter.state(session)
    const now = JSON.stringify([
      state.host.renderCount,
      state.host.workClaims,
      state.paints.map((p) => p.paints),
      state.uploads,
    ])
    if (now !== previous) {
      stable = performance.now()
      previous = now
    }
    if (performance.now() - stable >= 210 && state.host.workClaims === 0) return true
    await pause(40)
  }
  return false
}
async function mount(mode) {
  current = studio.show(mode)
  await until(() => ready(current), 'No accepted visible ' + mode + ' layout: ' + captureEngine().name)
  list().scrollTop = 0
  await frame()
  point(0.18, 0.22)
  if (!await settle(current)) throw Error('Workspace did not reach idle before measurement')
  return current
}

async function timeSweep(mode, block) {
  say('timing', 'Sweeping the shared light. Leave this page open.')
  const session = await mount(mode)
  const before = meter.state(session)
  const eventCount = result.events.length
  const gpu = meter.start()
  const intervals = []
  const first = await frame()
  let last = first
  while (last - first < 1600) {
    const u = (last - first) / 1600
    point(0.5 - 0.37 * Math.cos(u * 2 * Math.PI), 0.52 - 0.33 * Math.sin(u * 2 * Math.PI))
    if (mode === 'unlit') requestGpuFrame(session.id)
    const now = await frame()
    intervals.push(now - last)
    last = now
  }
  meter.stop()
  if (session.renderer) await session.renderer.device.queue.onSubmittedWorkDone()
  await frame()
  await frame()
  const after = meter.state(session)
  const quiet = await settle(session)
  const idleStart = meter.state(session)
  await pause(600)
  const idleEnd = meter.state(session)
  return {
    mode,
    block,
    intervals,
    work: workDelta(before, after),
    quiet,
    idle: workDelta(idleStart, idleEnd),
    gpu,
    visible: visibleParts(list()).map((r) => r.id),
    accepted: [...session.accepted],
    size: [list().clientWidth, list().clientHeight],
    fallback: session.renderer?.isFallbackAdapter ?? null,
    stampSupport: session.renderer?.device.features.has('timestamp-query') ?? false,
    errors: [
      ...session.lost,
      ...(session.renderer?.validationErrors ?? []),
      ...after.paints.filter((p) => p.errors).map((p) => p.lastError),
    ],
    stayedVisible: !document.hidden && result.events.length === eventCount,
  }
}
async function snapshot(session, x, y) {
  return readLayout(session, () => {
    point(x, y)
    requestGpuFrame(session.id)
  })
}
async function positions(session) {
  const scroll = list()
  const maximum = scroll.scrollHeight - scroll.clientHeight
  const count = Math.max(1, Math.ceil(maximum / (scroll.clientHeight * 0.62)))
  const stops = maximum > 0 ? Array.from({ length: count + 1 }, (_, i) => Math.round((maximum * i) / count)) : [0]
  const views = []
  for (const top of stops) {
    scroll.scrollTop = top
    await frame()
    await frame()
    await until(() => ready(session), 'Visible surfaces did not enter the scene after scroll')
    await settle(session)
    const images = []
    for (const [x, y] of [
      [0.18, 0.22],
      [0.82, 0.74],
      [0.82, 0.22],
      [0.18, 0.22],
    ])
      images.push(await snapshot(session, x, y))
    views.push({ top: scroll.scrollTop, images })
  }
  return views
}
function markerBox() {
  const r = list().querySelector('[data-part="mark"]').getBoundingClientRect()
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}
function focusMark() {
  const scroll = list(),
    r = scroll.querySelector('[data-part="mark"]').getBoundingClientRect()
  scroll.scrollTop += r.top - scroll.getBoundingClientRect().top - scroll.clientHeight * 0.48
}
function diagnostics(session) {
  const canvas = workspaceCanvas()
  return {
    canvas: canvas ? [canvas.width, canvas.height] : null,
    host: getGpuHostStats(session.id),
    firstSceneAt: session.firstSceneAt,
    keySize: session.key.get().size,
    sources: paintStats(),
    marks: session.marks,
    previews: session.previews,
    accepted: [...session.accepted],
    lost: session.lost,
    errors: session.renderer?.validationErrors ?? [],
  }
}

async function measureScroll() {
  const session = current
  const scroll = list()
  if (scroll.scrollTop !== 0 || !await settle(session)) throw Error('Start the scroll measurement at rest at the top')
  const before = meter.state(session)
  const canvas = workspaceCanvas()
  const anchor = canvas.style.transform
  const scrollTops = []
  const drawTops = []
  let reanchored = false
  const onScroll = () => scrollTops.push(scroll.scrollTop)
  scroll.addEventListener('scroll', onScroll, { passive: true })
  const stopDraw = afterEachRender(session.renderer, () => {
    drawTops.push(scroll.scrollTop)
    if (canvas.style.transform !== anchor) reanchored = true
  })
  const gpu = meter.start()
  const intervals = []
  try {
    let last = await frame()
    for (let i = 1; i <= 64; i++) {
      scroll.scrollTop = 4 * Math.min(i, 64 - i)
      const now = await frame()
      intervals.push(now - last)
      last = now
    }
    await frame()
    await frame()
  } finally {
    meter.stop()
    stopDraw()
    scroll.removeEventListener('scroll', onScroll)
  }
  await session.renderer.device.queue.onSubmittedWorkDone()
  if (!await settle(session)) throw Error('Scroll measurement never settled')
  const after = meter.state(session)
  await pause(350)
  return {
    firstSceneAt: session.firstSceneAt, intervals, gpuMs: gpu.values, scrollTops, drawTops, reanchored,
    work: workDelta(before, after), idle: workDelta(after, meter.state(session)),
  }
}
function traceActivation(pointerId) {
  const route = []
  const listen = (event) => {
    const part =
      event.target instanceof Element
        ? event.target.closest('[data-content]')?.getAttribute('data-content')
        : null
    if (part) route.push({ type: event.type, part, trusted: event.isTrusted })
  }
  for (const type of ['pointerdown', 'pointerup', 'click']) addEventListener(type, listen, true)
  const release = new Promise((resolve) => {
    const finish = (name) => {
      clearTimeout(timeout)
      removeEventListener('pointerup', up, true)
      removeEventListener('pointercancel', up, true)
      resolve(name)
    }
    const up = (event) => {
      if (event.isTrusted && event.pointerId === pointerId) finish(event.type)
    }
    const timeout = setTimeout(() => finish('release-unobserved'), 8000)
    addEventListener('pointerup', up, true)
    addEventListener('pointercancel', up, true)
  })
  return {
    route,
    release,
    close() {
      for (const type of ['pointerdown', 'pointerup', 'click']) removeEventListener(type, listen, true)
    },
  }
}
async function recordTap(session, before, initial, trace) {
  const released = await trace.release
  await pause(350)
  await settle(session)
  trace.close()
  const after = meter.state(session)
  const image = await snapshot(session, 0.18, 0.22)
  const button = session.live.get('mark')?.querySelector('button')
  result.interaction = {
    before: initial.indicator,
    after: image.indicator,
    pressed: button?.getAttribute('aria-pressed'),
    marks: session.marks,
    released,
    route: trace.route,
    work: workDelta(before, after),
    startLedger: before.paints,
    endLedger: after.paints,
    uploadsBefore: before.uploads,
    uploadsAfter: after.uploads,
    pointer: result.events.findLast((e) => e.name === 'mark-pointer'),
    diagnostics: diagnostics(session),
  }
  await save('layout-complete', true)
  say(
    'done',
    session.marks === 1
      ? 'Saved. You can close this page or move the light with the slider.'
      : 'Saved. The tap did not activate the button exactly once. You can close this page.',
  )
  lamp.disabled = false
  await wake?.release().catch(() => {})
}
async function requestTap(session) {
  focusMark()
  await frame()
  await frame()
  await until(() => ready(session), 'The action did not return to view')
  await settle(session)
  const inView = visibleParts(list()).some((part) => part.id === 'mark')
  if (!inView) throw Error('The action is outside the visible layout')
  const initial = await snapshot(session, 0.18, 0.22)
  await settle(session)
  const armed = meter.state(session)
  const armedAt = performance.now()
  const pointer = (e) => {
    if (!e.isTrusted) return
    const r = list().querySelector('[data-part="mark"]').getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return
    const before = meter.state(session)
    result.waitingForTap = { durationMs: performance.now() - armedAt, work: workDelta(armed, before) }
    result.events.push({
      name: 'mark-pointer',
      type: e.pointerType,
      x: e.clientX,
      y: e.clientY,
      at: performance.now(),
    })
    removeEventListener('pointerdown', pointer, true)
    say('saving', 'Checking the changed button and saving the result…')
    void recordTap(session, before, initial, traceActivation(e.pointerId)).catch(fail)
  }
  await save('awaiting-mark')
  addEventListener('pointerdown', pointer, { capture: true, passive: true })
  say('tap', 'Tap “Mark take” once. Then wait for “Saved”.')
}
async function fail(error) {
  const detail = String(error.message ?? error)
  result.failures.push({ step: message.dataset.step, detail, diagnostics: current ? diagnostics(current) : null })
  say('error', 'Test stopped: ' + detail)
  await save('failed', true).catch(() => {})
  await wake?.release().catch(() => {})
}
async function run() {
  lamp.disabled = true
  void navigator.wakeLock
    ?.request('screen')
    .then((v) => {
      wake = v
    })
    .catch(() => {})
  say('opening', 'Preparing the recording workspace…')
  await save('opened')
  const native = await mount('native')
  if (list().scrollWidth > list().clientWidth + 1) throw Error('The native workspace overflows horizontally')
  result.native = {
    parts: [...native.live.keys()],
    geometry: visibleParts(list()),
    marks: markerBox(),
    size: [list().clientWidth, list().clientHeight],
  }
  const orders = [
    ['unlit', 'opaque', 'glass'],
    ['opaque', 'glass', 'unlit'],
    ['glass', 'unlit', 'opaque'],
  ]
  result.nativeTiming = await timeSweep('native', 0)
  for (const [i, order] of orders.entries()) {
    for (const mode of order) result.timings.push(await timeSweep(mode, i + 1))
    await save('timing-block-' + (i + 1))
  }
  for (const mode of ['fault', 'opaque', 'glass']) {
    say('pixels', 'Checking each element under the same light. The page will scroll by itself.')
    const session = await mount(mode)
    result.views[mode] = await positions(session)
    await save('pixels-' + mode)
  }
  result.elapsedMs = performance.now() - start
  await requestTap(current)
}

// Automation drives normal UI events; these bounds map the live source back to its page slot.
window.layoutTest = {
  result,
  markerBox,
  diagnostics: () => diagnostics(current),
  measureScroll,
  measureLight: timeSweep,
  visibleParts: () => visibleParts(list()),
  snapshot: () => snapshot(current, 0.18, 0.22),
  settle: () => settle(current),
  original: (part, selector) => current.live.get(part)?.querySelector(selector),
  controlPoint(part, selector) {
    const root = current.live.get(part),
      control = root?.querySelector(selector)
    if (!control) throw Error('Missing control ' + part + ' ' + selector)
    const scroll = list(),
      slot = scroll.querySelector('[data-part="' + part + '"]')
    const parent = scroll.getBoundingClientRect(),
      initial = slot.getBoundingClientRect()
    scroll.scrollTop += initial.top - parent.top - Math.max(0, (parent.height - initial.height) / 2)
    const box = slot.getBoundingClientRect(),
      a = root.getBoundingClientRect(),
      b = control.getBoundingClientRect()
    return {
      x: box.x + ((b.x + b.width / 2 - a.x) * box.width) / a.width,
      y: box.y + ((b.y + b.height / 2 - a.y) * box.height) / a.height,
    }
  },
  setLight: point,
  requestFrame: () => requestGpuFrame(current.id),
}
async function runMaterialCostCheck() {
  const mode = params.get('mode') ?? 'opaque'
  if (!['native', 'unlit', 'opaque', 'glass'].includes(mode)) throw Error('Unknown material cost mode')
  const sweep = await timeSweep(mode, 1)
  result.timings.push(sweep)
  checkMaterialSweep(sweep)
  const samples = []
  if (mode !== 'native') {
    for (const [x, y] of sampleLightPositions) samples.push(await snapshot(current, x, y))
  }
  const canvas = workspaceCanvas()
  result.materialCost = { mode, rig, firstSceneAt: current.firstSceneAt, canvas: canvas && [canvas.width, canvas.height], samples }
  await save('material-cost', true)
  say('done', 'Saved. You can close this page.')
}
async function runScrollLightCheck() {
  say('checking-scroll', 'Checking the light during a short scroll. Leave the list still for a moment.')
  const session = await mount('glass')
  const { checkPhoneScrollLight } = await import('./scrollLightCheck.mjs')
  const stops = await checkPhoneScrollLight(session)
  result.scrollLighting = stops
  if (stops.some(s => s.response - s.noise < 1)) throw Error('The reference highlight did not change while scrolling')
  if (stops.some(s => s.error - s.noise > 1)) throw Error('The highlight stayed behind as the card scrolled')
  await save('scroll-light', true)
  say('explore', 'Swipe up under Takes, let the list coast, then swipe back down.')
}

if (params.get('check') === 'material-cost') void runMaterialCostCheck().catch(fail)
else if (params.get('check') === 'scroll-light') void runScrollLightCheck().catch(fail)
else if (params.has('run')) void run().catch(fail)
else {
  say('explore', 'Field recordings · move the light, select a take, or mark it.')
  const mode = params.get('mode') ?? 'glass'
  if (!['native', 'unlit', 'opaque', 'glass'].includes(mode)) throw Error('Unknown material layout mode')
  void mount(mode).catch(fail)
}
