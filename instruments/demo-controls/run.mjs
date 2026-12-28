// demo-controls gate — does each public demo's main control take a pointer
// across at least 24 px each way, and does Tab reach it?
//
// The launch bar (19 Dec 2026) asks this of every demo in the catalogue at a
// desktop window and at a 390 x 844 phone. A control's CSS box does not answer
// it: an invisible pseudo-element can widen the area that takes a press, and
// a neighbour or a canvas can cover part of the box. So the gate moves a real
// mouse and reads which element each move reached. A move counts for the
// control when its target is the control, sits inside it, or is a label for
// it. Content parked on a Surface is reached through the relay, so a window
// capture listener reads the relayed target that follows the browser's own.
// A control the centre move does not reach fails. On each axis the gate then
// probes the ends of a 24 px window around the centre, and measures the axis
// by bisection only when an end misses.
//
// The gate first stepped one pixel at a time from the centre, 48 moves per
// control. On CI's software renderer (20 Dec 2026) a move over Knobs or
// Postcard costs 1 to 2 s, and the whole gate ran past 48 min. Probing the
// window ends brought it to 18 min on html-in-canvas and 21 on snapDOM.
//
// The audit before this gate (19 Dec 2026, Chrome 159) measured the Review
// notes grip at 12 x 8 px, Tear planner's task checkbox at 16 x 16 and its
// task field 16 px tall. Flight's done checkbox and Genie's checkbox label
// were 16 and 20 px tall, and the Knobs move handle 19 px tall.
//
// Keyboard reach: the gate presses Tab from the top of the demo page until
// focus has visited every listed control or wrapped. A control it never
// focused fails.
//
// Runs both capture engines, html-in-canvas and snapDOM, unless ENGINE names
// one. The snapDOM run launches Chrome without the CanvasDrawElement flag, so
// it is also the no-flag path. DEMOS=<id,...> and VIEWPORTS=<desktop,phone>
// narrow a run. FAULT names a deliberate fault from sourcePatches.mjs, and the
// run must then fail.
// Limits: Tab reaching a control does not show that a key operates it.
import { fixtureServer, evidenceDirectory } from '../apiBrowser.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { writeFaultReport, failureOf } from '../faultReport.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { waitForSurfaceInput } from '../surfaceInput.mjs'
import { LAMP_DEADLINE_MS } from '../lampDeadline.mjs'
import { DEMO_CONTROLS, DEMO_OPENINGS } from './controls.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'

// WCAG 2.5.8 Target Size (Minimum), the launch bar's line 6.
const MIN_TARGET = 24
// Tab presses before the gate gives up on a control. The longest demo page
// (Flight, eight cards with four controls each, plus the shell's own) holds
// under 60 stops.
const MAX_TABS = 120
const VIEWPORTS = {
  desktop: { width: 1280, height: 800, deviceScaleFactor: 2, isMobile: false, hasTouch: false },
  phone: { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
}
// The demo has painted. Traced on the M2 with snapDOM (2026-12-20), Genie
// made 10 captures in its first 8 s, the first at 1.1 s, and Flight made
// none. Holding the first capture to 3.5 to 6.5 s left both demos' results
// unchanged. A demo whose opening moves a control declares it in
// DEMO_OPENINGS, and the gate waits for that opening.
const SETTLE_MS = 3000
// How long the gate waits, after SETTLE_MS, for every listed control to be
// shown and for the demo's opening (DEMO_OPENINGS) to finish. The gate serves
// the lab from a Vite dev server, which transforms each module on its first
// request: Genie, the first demo a run loads, showed none of its controls 6 s
// after navigation and all of them on the retry (snapDOM on CI, 2026-12-20).
// A control still missing at the limit fails as not shown.
const SHOWN_MS = 30000

const chromePath = findChrome()
if (!chromePath) throw new Error('no Chrome executable found (set CHROME_PATH)')
const engines = process.env.ENGINE ? [process.env.ENGINE] : ['html-in-canvas', 'snapdom']
const viewports = process.env.VIEWPORTS ? process.env.VIEWPORTS.split(',') : Object.keys(VIEWPORTS)
const fault = process.env.FAULT || null
if (fault && !Object.hasOwn(faults, fault)) throw new Error(`Unknown FAULT ${fault}; known: ${Object.keys(faults).join(', ')}`)
if (process.env.API_LAB_URL) throw new Error('API_LAB_URL serves no source patches; let the gate start its own lab server')
const output = await evidenceDirectory('demo-controls')
const server = await fixtureServer('apps/lab', 'API_LAB_URL', output, [sourcePatchPlugin('demo-controls-patches', sourcePatches, () => ({ fault }))])
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ── page side ─────────────────────────────────────────────────────────────

// Every selector in `sels` matches a shown element, and the demo's opening, if
// it has one, shows its `count` elements. "Shown" is the test locate() uses.
function settled(sels, opening) {
  const shown = (sel) => [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length > 0).length
  return sels.every((sel) => shown(sel) > 0) && (!opening || shown(opening.sel) >= opening.count)
}

function install(controls) {
  // What each move reached: the browser's own pointermove target, unless the
  // relay then dispatched the move into parked content, whose target a press
  // there would reach. The relay dispatches during the browser's own
  // dispatch. A trusted pointerover can follow it in the same move, when the
  // canvas turns solid under the pointer, so pointerover is not read.
  const state = { trusted: null, relayed: null, seen: [] }
  const describe = (event) => `${event.type}${event.isTrusted ? '' : '(relayed)'}:${event.target?.tagName?.toLowerCase()}.${event.target?.classList?.[0] ?? ''}`
  window.addEventListener('pointermove', (event) => {
    state.seen.push(describe(event))
    if (event.isTrusted) { state.trusted = event.target; state.relayed = null } else state.relayed = event.target
  }, true)
  const parked = (el) => Boolean(el.closest('[data-munari-source-host]'))
  window.__demoControls = {
    // Where to point at a control: the centre of the first copy shown on the
    // page that is on top there. A Surface can keep a copy of its content on
    // the page under another element, as Review notes keeps each note on the
    // teapot under its place in the thread. With no copy on top, a canvas
    // drawing the content may relay the press, so the first page copy's
    // centre is still the place to try; with no page copy, a parked one.
    // Both bindings mark a Surface's parked source root, so a copy inside one
    // is parked on every capture engine.
    locate(name) {
      const control = controls.find((c) => c.name === name)
      const shown = [...document.querySelectorAll(control.sel)].filter((el) => el.getClientRects().length > 0)
      const onPage = shown.filter((candidate) => !parked(candidate))
      const centreOf = (el) => {
        el.scrollIntoView({ block: 'center', inline: 'center' })
        const box = el.getBoundingClientRect()
        return { parked: false, x: box.left + box.width / 2, y: box.top + box.height / 2 }
      }
      for (const el of onPage) {
        const centre = centreOf(el)
        const top = document.elementFromPoint(centre.x, centre.y)
        if (top && (el.contains(top) || top.closest('label')?.control === el)) return centre
      }
      if (onPage.length) return centreOf(onPage[0])
      return shown.length ? { parked: true } : null
    },
    // The control a pointer move reached. A Surface can hold more than one
    // instance of its content, and a press on any instance reaches the same
    // control, so any element the control's selector matches counts.
    take() {
      const target = state.relayed ?? state.trusted
      state.trusted = null
      state.relayed = null
      state.lastSeen = state.seen
      state.seen = []
      if (!(target instanceof Element)) return null
      const reached = target.closest('label')?.control ?? target
      return controls.find((control) => reached.closest(control.sel))?.name ?? null
    },
    seen: () => state.lastSeen,
    focused() {
      const el = document.activeElement
      return el ? controls.find((control) => el.closest(control.sel))?.name ?? null : null
    },
  }
}

// The centre of a parked control on screen. `plane` names the Surface host and
// the flat mesh it is drawn on, the same projection as lab-interactions'
// sourcePoint. Without one, the control's parked root must sit in a /gpu
// Surface element, whose scene draws the root over the element's page slot at
// rest (gpuPage.mjs). A copy inside an inert subtree takes no input, so the
// first other copy is projected.
function projectParked({ sel, plane }) {
  if (!plane) {
    for (const target of document.querySelectorAll(sel)) {
      const root = target.closest('[data-munari-source-host]')
      const slot = root?.closest('[data-munari-surface-element]')?.querySelector(':scope > [data-gpu-page-slot]')
      if (!slot || target.closest('[inert]')) continue
      const rootBox = root.getBoundingClientRect()
      const slotBox = slot.getBoundingClientRect()
      const box = target.getBoundingClientRect()
      if (rootBox.width <= 0 || slotBox.width <= 0) return null
      const scale = slotBox.width / rootBox.width
      return { x: slotBox.left + (box.left + box.width / 2 - rootBox.left) * scale, y: slotBox.top + (box.top + box.height / 2 - rootBox.top) * scale }
    }
    return null
  }
  const host = document.querySelector(`[data-munari-source-host][data-munari-surface="${plane.source}"]`)
  const target = host?.querySelector(sel)
  const mesh = window.__r3f?.scene?.getObjectByName(plane.mesh)
  if (!host || !target || !mesh?.geometry) return null
  mesh.geometry.computeBoundingBox()
  const bounds = mesh.geometry.boundingBox
  const hostBox = host.getBoundingClientRect()
  const box = target.getBoundingClientRect()
  if (!bounds || hostBox.width <= 0 || box.width <= 0) return null
  const u = (box.left + box.width / 2 - hostBox.left) / hostBox.width
  const v = (box.top + box.height / 2 - hostBox.top) / hostBox.height
  const point = mesh.position.clone().set(bounds.min.x + (bounds.max.x - bounds.min.x) * u, bounds.max.y - (bounds.max.y - bounds.min.y) * v, 0)
  mesh.localToWorld(point)
  point.project(window.__r3f.camera)
  const canvas = window.__r3f.gl.domElement.getBoundingClientRect()
  return { x: canvas.left + ((point.x + 1) / 2) * canvas.width, y: canvas.top + ((1 - point.y) / 2) * canvas.height }
}

// ── measurement ───────────────────────────────────────────────────────────

// A Surface's canvas takes the pointer only while a Surface is under it, and
// it learns that from the previous move. After a jump the first move can
// reach whatever the pointer left, so every read lets two frames pass and
// moves again first. Without that, a probe past a control's edge can read the
// control the pointer came from and pass a hit area that is too small.
async function hitAt(page, x, y) {
  await page.mouse.move(x, y)
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await page.mouse.move(x + 0.25, y)
  await page.mouse.move(x, y)
  return page.evaluate(() => window.__demoControls.take())
}

async function reaches(page, name, px, py, bounds) {
  if (px < 0 || py < 0 || px >= bounds.width || py >= bounds.height) return false
  return (await hitAt(page, px, py)) === name
}

// How far from the centre the pointer still reaches `name` in one direction,
// up to `limit` px, by bisection. A hit area with a hole would read short or
// long here; no listed control has one.
async function reach(page, name, x, y, dx, dy, limit, bounds) {
  let lo = 0
  let hi = limit
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (await reaches(page, name, x + dx * mid, y + dy * mid, bounds)) lo = mid
    else hi = mid - 1
  }
  return lo
}

// The hit length along one axis, capped at MIN_TARGET. Most controls pass on
// the two ends of a MIN_TARGET window around the centre. Otherwise the axis
// is measured, so a failure names the real size.
async function axis(page, name, x, y, dx, dy, bounds) {
  const before = MIN_TARGET / 2
  const after = MIN_TARGET - 1 - before
  if (await reaches(page, name, x - dx * before, y - dy * before, bounds) && await reaches(page, name, x + dx * after, y + dy * after, bounds)) return MIN_TARGET
  const back = await reach(page, name, x, y, -dx, -dy, MIN_TARGET - 1, bounds)
  const need = MIN_TARGET - 1 - back
  if (await reaches(page, name, x + dx * need, y + dy * need, bounds)) return MIN_TARGET
  return back + 1 + await reach(page, name, x, y, dx, dy, need - 1, bounds)
}

async function hitSize(page, name, x, y, bounds) {
  return { width: await axis(page, name, x, y, 1, 0, bounds), height: await axis(page, name, x, y, 0, 1, bounds) }
}

// Waits up to SHOWN_MS for every control to be shown and the demo's opening
// to finish. Returns the problem when the opening has not finished by then; a
// control still missing is reported where it is located.
async function waitUntilSettled(page, demo, controls) {
  const opening = DEMO_OPENINGS[demo] ?? null
  try {
    await page.waitForFunction(settled, { timeout: SHOWN_MS, polling: 100 }, controls.map((control) => control.sel), opening)
    return null
  } catch (error) {
    if (error?.name !== 'TimeoutError') throw error
  }
  if (!opening || (await page.evaluate(settled, [], opening))) return null
  return `opening: ${opening.what} not shown within ${SHOWN_MS / 1000} s`
}

async function measureDemo(browser, engine, demo, viewport) {
  const controls = DEMO_CONTROLS[demo].filter((control) => !control.desktopOnly || viewport === 'desktop')
  const problems = []
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  try {
    await page.setViewport(VIEWPORTS[viewport])
    // Postcard falls back to its page without the light where a software
    // renderer misses the lamp deadline, as on CI (decisions/lab.md #57).
    await page.goto(`${server.url}/?scene=${demo}&framed&lampDeadlineMs=${LAMP_DEADLINE_MS}${engine === 'snapdom' ? '&capture=snapdom' : ''}`, { waitUntil: 'load' })
    await sleep(SETTLE_MS)
    // A control drawn on a Surface's mesh shows its page copy until the mesh
    // takes the pointer. Located before then, a press at its centre reaches
    // the canvas with nothing relayed (CI, 2026-12-20).
    for (const mesh of new Set(controls.flatMap((control) => (control.plane ? [control.plane.mesh] : [])))) await waitForSurfaceInput(page, mesh)
    await page.evaluate(install, controls)
    const unsettled = await waitUntilSettled(page, demo, controls)
    if (unsettled) problems.push(unsettled)
    const bounds = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    for (const control of controls) {
      const where = await page.evaluate((name) => window.__demoControls.locate(name), control.name)
      if (!where) { problems.push(`${control.name}: not shown`); continue }
      let centre = where
      if (where.parked) {
        centre = await page.evaluate(projectParked, control)
        if (!centre) { problems.push(`${control.name}: parked, and ${control.plane ? 'its Surface mesh could not be projected' : 'no /gpu page slot shows where it is drawn'}`); continue }
      }
      await sleep(100)
      if ((await hitAt(page, centre.x, centre.y)) !== control.name) {
        const there = await page.evaluate(({ x, y }) => { const el = document.elementFromPoint(x, y); return el ? `${el.tagName.toLowerCase()}.${el.classList[0] ?? ''}` : 'nothing' }, centre)
        const seen = await page.evaluate(() => window.__demoControls.seen().join(' '))
        problems.push(`${control.name}: a pointer at its centre reaches ${there}, not the control [${seen}]`)
        continue
      }
      const size = await hitSize(page, control.name, centre.x, centre.y, bounds)
      if (size.width < MIN_TARGET || size.height < MIN_TARGET) problems.push(`${control.name}: hit area ${size.width} x ${size.height} px, under ${MIN_TARGET}`)
    }
    // Keyboard reach, from the top of the page.
    await page.mouse.move(0, 0)
    await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0) })
    const reached = new Set()
    let first = null
    for (let i = 0; i < MAX_TABS && reached.size < controls.length; i++) {
      await page.keyboard.press('Tab')
      const at = await page.evaluate(() => {
        const el = document.activeElement
        return { name: window.__demoControls.focused(), key: el ? `${el.tagName}#${[...document.querySelectorAll('*')].indexOf(el)}` : null }
      })
      if (at.name) reached.add(at.name)
      if (first === null) first = at.key
      else if (at.key === first) break
    }
    for (const control of controls) if (!reached.has(control.name)) problems.push(`${control.name}: Tab never reaches it`)
  } finally {
    await page.close()
  }
  if (errors.length) problems.push(`page errors: ${errors.join('; ').slice(0, 300)}`)
  return problems
}

// ── run ───────────────────────────────────────────────────────────────────

const cases = []
let browser = null
try {
  const listed = Object.keys(DEMO_CONTROLS)
  const demos = process.env.DEMOS ? process.env.DEMOS.split(',') : listed
  for (const engine of engines) {
    browser = await launchChrome({
      executablePath: chromePath, headless: true, defaultViewport: null, protocolTimeout: 60_000,
      args: [...WEBGPU_CHROME_ARGS, ...(engine === 'snapdom' ? [] : ['--enable-features=CanvasDrawElement']), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
    })
    if (cases.length === 0) {
      // Every demo in the catalogue has an entry in the list.
      const probe = await browser.newPage()
      await probe.goto(`${server.url}/`, { waitUntil: 'load' })
      const catalogue = await probe.evaluate(() => import('/src/components/sceneCatalog.ts').then((m) => m.DEMOS.map((d) => d.id)))
      await probe.close()
      const missing = catalogue.filter((id) => !listed.includes(id))
      cases.push({ label: 'catalogue', failure: missing.length ? `demos with no control list: ${missing.join(', ')}` : null })
    }
    for (const demo of demos) {
      for (const viewport of viewports) {
        const label = `${demo} ${viewport} ${engine}`
        const started = Date.now()
        let failure
        try {
          const problems = await measureDemo(browser, engine, demo, viewport)
          failure = problems.length ? problems.join('; ') : null
        } catch (error) {
          failure = failureOf(error)
        }
        cases.push({ label, failure })
        console.log(`${failure ? 'FAIL' : 'ok  '} ${label} (${Math.round((Date.now() - started) / 1000)} s)${failure ? `\n       ${failure}` : ''}`)
      }
    }
    await browser.close()
    browser = null
  }
} finally {
  await browser?.close()
  await server.close()
}
writeFaultReport(fault, cases)
const failed = cases.filter((c) => c.failure)
if (failed.length) {
  console.error(`demo-controls gate FAILED (${failed.length} of ${cases.length})`)
  process.exitCode = 1
} else {
  console.log(`demo-controls gate PASSED (${cases.length} cases)`)
}
