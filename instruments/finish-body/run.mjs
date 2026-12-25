// Finish body probe — does a finish card ever show the page behind it while
// its Surface moves between the page and the scene?
//
// The law (decisions.md #79): a finish's body color is `--munari-body` on the
// page element and `transparent` on the capture root, except while the
// capture root stands in for the page copy, when it holds the color. Every
// frame of a handoff then shows the card's body, on the page or lit in the
// scene. The fault, m2 2026-11-26: with `transparent` in the stand-in state,
// a lift with a focused field showed the page behind the card for 4 frames on
// the native path.
//
// Each case runs on a fresh page. It gives the settings card a saturated green
// body and records the handoff, every page frame of it (finishRecorders.mjs:
// BeginFrame on Linux, the screencast elsewhere). It then reads a band of the
// card's top padding, where no content sits, in every recorded image. An image
// whose band is mostly the page ground color fails. Before the cases, each
// engine shows a ground-colored patch over the band for one page frame, and
// the recording must catch it. A recording that skips a page frame is
// unverified and retried, up to three times.
//
// The cases: the page takes over, a lift, a field focused on the page and
// then lifted, a body color change in the scene, and a renderer loss after a
// return. A last page clicks a button, a segment and a play control through
// the scene and types into a field, and checks each result in the DOM.
//
// Limits: the band covers one card edge. It does not judge text, other
// cards, or a lit body that drifts toward the ground color without matching it.
//
// Ownership: the lab's finish-demo scene owns the page; this probe owns the
// recording and its judgment. CI runs it in the gpu-bake job.
//
// FINISH_BODY_ENGINES=auto|snapdom picks the engine, and HEADED=1 shows Chrome.
// On Linux, set CHROME_HEADLESS_SHELL to a chrome-headless-shell.
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import { createServer } from 'vite'
import { IncompleteScreencastError } from '../screencastCoverage.ts'
import { scoreScreencast } from '../screencastRecording.ts'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { HTML_IN_CANVAS_ENGINE, SNAPDOM_ENGINE } from '../captureEngineNames.ts'
import { platformFinishRecorder } from './finishRecorders.mjs'
import { failureOf, writeFaultReport } from '../faultReport.mjs'
import { faultGate } from './faults.mjs'
import { bandOf, clickButton, clickThroughScene, createBandScorer, installDeviceLoss, presentationOf, setBody, sleep } from './finishPage.mjs'
import { armHardDeadline } from '../hardDeadline.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const RECORDER = platformFinishRecorder()
const HEADED = process.env.HEADED === '1'
const ENGINES = (process.env.FINISH_BODY_ENGINES ?? 'auto,snapdom').split(',')

// A green and a blue far from the light page ground (about rgb(244, 242, 238)),
// so a lit body never reads as the ground and the ground always does.
const BODY = '#2e7d32'
const CHANGED_BODY = '#1565c0'
// A band pixel matches the ground when its summed RGB distance from the ground
// is at most this. JPEG at quality 100 moves a flat color by under 10.
const GROUND_DISTANCE = 40
// An image shows the ground when more than half its band matches it. A
// missing body matches about 100%; a body on the page or in the scene, 0%.
const SHOWN_FRACTION = 0.5
const ATTEMPTS = 3
// A deliberate fault, named by FINISH_BODY_FAULT, that the probe must fail on
// (faults.mjs).
const FAULT = process.env.FINISH_BODY_FAULT ?? ''
const FAULTS = Object.keys(faultGate.faults)
if (FAULT && !FAULTS.includes(FAULT)) throw new Error(`FINISH_BODY_FAULT=${FAULT} is not one of ${FAULTS.join(', ')}`)

// The images a row fault leaves for the verdict. The control keeps all of
// them, so a row fault fails the case it names, not the control.
function faultedRows(rows, control) {
  if (control) return rows
  const half = Math.ceil(rows.length / 2)
  if (FAULT === 'empty-recording') return []
  if (FAULT === 'missing-first') return rows.slice(half)
  if (FAULT === 'missing-last') return rows.slice(0, half)
  return rows
}

// BODY is green over blue and CHANGED_BODY blue over green, and shading
// scales the channels together, so the larger of the two names the body.
const bodyShown = ([, green, blue]) => (blue > green ? CHANGED_BODY : BODY)
const problems = []
// Each case the run finished, with its failures joined or null, for the fault
// report (faultReport.mjs); `current` names the case a throw interrupts.
const cases = []
let current = 'setup'
function record(label, failures) {
  cases.push({ label, failure: failures.length ? failures.join('; ') : null })
  for (const failure of failures) problems.push(`${label}: ${failure}`)
}
let server
let browser
const deadline = armHardDeadline(import.meta.url, () => browser?.process()?.kill('SIGKILL'))

// ── page setup ─────────────────────────────────────────────────────────

async function openBench(port, engine) {
  const bench = await RECORDER.openPage(browser)
  const { page } = bench
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(String(error)))
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 })
  await page.evaluateOnNewDocument(installDeviceLoss, FAULT)
  const forced = engine === 'snapdom' ? '&capture=snapdom' : ''
  await page.goto(`http://localhost:${port}/?scene=finish-demo${forced}`, { waitUntil: 'load' })
  await page.waitForFunction(
    () => document.querySelector('.fd-grid [data-context="settings"]') && document.fonts.status === 'loaded' && window.__munari,
    { timeout: 20_000 },
  )
  await page.mouse.move(2, 2)
  await sleep(2500)
  const actual = await page.evaluate(() => window.__munari.engine())
  const expected = engine === 'snapdom' ? SNAPDOM_ENGINE : HTML_IN_CANVAS_ENGINE
  if (actual !== expected) throw new Error(`asked for ${engine} and got the ${actual} engine`)
  await page.evaluate(() => [...document.querySelectorAll('.fd-rail--controls .fd-finish')].find((b) => b.textContent.includes('Settings form')).click())
  await setBody(page, BODY)
  await sleep(1500)
  return { bench, page, pageErrors, engine: actual }
}

// ── recording ──────────────────────────────────────────────────────────

// Records `action`, then `settleMs`, and scores the images of the page frames
// from the one before the action to the one after the settle. An incomplete
// recording still reports the ground it showed in that span.
async function recordBand({ bench, page }, action, settleMs, control) {
  const band = await bandOf(page)
  if (band.width < 40 || band.height < 2) throw new Error(`the settings card has no usable padding band: ${JSON.stringify(band)}`)
  return bench.record(action, settleMs, async (capture, selectedIndices, requireCoverage, span) => {
    const scored = await scoreScreencast(page, capture, {
      selectedIndices,
      context: { band, distance: GROUND_DISTANCE },
      createScorer: createBandScorer,
    })
    const recorded = scored.rows.map((row) => ({ t: row.t, pageFrame: row.pageFrame, ground: row.value?.ground ?? null, color: row.value?.color ?? null }))
    const rows = faultedRows(recorded, control)
    let unverified = null
    let covered = []
    try {
      // A row fault refuses a recording only if the recording was complete
      // before the fault dropped rows; otherwise the refusal is the recorder's.
      if (rows !== recorded) requireCoverage(recorded)
    } catch (error) {
      if (!(error instanceof IncompleteScreencastError)) throw error
      unverified = `the recording was incomplete before the fault: ${error.message}`
    }
    if (unverified === null) {
      try {
        covered = requireCoverage(rows)
      } catch (error) {
        if (!(error instanceof IncompleteScreencastError)) throw error
        unverified = error.message
      }
    }
    const judged = unverified ? rows.filter((row) => row.pageFrame !== null && row.pageFrame >= span.startFrame && row.pageFrame <= span.endFrame) : covered
    const shown = judged.filter((row) => row.ground !== null && row.ground > SHOWN_FRACTION)
    return {
      images: judged.length,
      groundImages: shown.length,
      worst: Math.max(0, ...judged.map((row) => row.ground ?? 0)),
      firstColor: covered.at(0)?.color ?? null,
      lastColor: covered.at(-1)?.color ?? null,
      unverified,
    }
  })
}

// ── cases ──────────────────────────────────────────────────────────────

const toPage = async (page) => {
  await clickButton(page, 'Show page HTML')
  await sleep(1500)
  if ((await presentationOf(page)) !== 'page') throw new Error('the card did not return to the page before the case')
}
const inScene = async (page) => {
  if ((await presentationOf(page)) !== 'scene') throw new Error('the card does not present in the scene before the case')
}

const CASES = [
  {
    name: 'control: ground over the band for one page frame',
    control: true,
    run: (page, record) => record(() => page.evaluate(async () => {
      const slot = document.querySelector('.fd-grid [data-context="settings"]')
      const rect = slot.getBoundingClientRect()
      const patch = document.createElement('div')
      patch.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;z-index:2147483646;pointer-events:none;background:${getComputedStyle(document.querySelector('.fd-page')).backgroundColor}`
      document.body.append(patch)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      patch.remove()
    }), 500),
  },
  {
    name: 'the page takes over',
    run: (page, record) => record(() => clickButton(page, 'Show page HTML'), 1500),
    after: async (page) => (await presentationOf(page)) === 'page' ? null : 'the card still presents in the scene',
  },
  {
    name: 'a lift',
    before: toPage,
    run: (page, record) => record(() => clickButton(page, 'Show finishes'), 2500),
    after: async (page) => (await presentationOf(page)) === 'scene' ? null : 'the card did not return to the scene',
  },
  {
    name: 'a field focused on the page, then lifted',
    before: toPage,
    run: (page, record) => record(async () => {
      await page.evaluate(() => document.querySelector('.fd-grid [data-context="settings"] input[type="text"]').focus())
      await sleep(800)
      if (FAULT !== 'no-lift') await clickButton(page, 'Show finishes')
    }, 2500),
    after: async (page) => {
      if ((await presentationOf(page)) !== 'scene') return 'the card did not return to the scene'
      const focused = await page.evaluate(() => document.activeElement?.closest('.fd-grid [data-context="settings"]') !== null && document.activeElement?.matches('input[type="text"]'))
      return focused ? null : 'the field lost focus in the lift'
    },
  },
  {
    name: 'a body color change in the scene',
    before: inScene,
    after: async (page) => (await presentationOf(page)) === 'scene' ? null : 'the card left the scene in the color change',
    run: (page, record) => record(() => setBody(page, FAULT === 'no-body-change' ? BODY : CHANGED_BODY), 1500),
    recorded: ({ firstColor, lastColor }) => {
      if (!firstColor || !lastColor) return 'the recording has no band color'
      if (bodyShown(firstColor) !== BODY) return `the band starts at rgb(${firstColor}), which shows ${CHANGED_BODY}, not ${BODY}`
      if (bodyShown(lastColor) !== CHANGED_BODY) return `the band ends at rgb(${lastColor}), which shows ${BODY}, not the new body ${CHANGED_BODY}`
      return null
    },
  },
  {
    name: 'a return, then renderer loss',
    run: (page, record, markLoss) => record(async () => {
      await clickButton(page, 'Show page HTML')
      await sleep(1500)
      await clickButton(page, 'Show finishes')
      await sleep(2000)
      const losses = FAULT === 'no-device-loss' ? [] : null
      markLoss()
      await page.evaluate((devices) => {
        window.__devicesAtLoss = window.__devicesRequested ?? 0
        window.__lostDevices = 0
        for (const lose of devices ?? window.__loseDevices ?? []) {
          lose()
          window.__lostDevices++
        }
      }, losses)
    }, 3000),
    after: async (page) => {
      const { lost, replaced } = await page.evaluate(() => ({ lost: window.__lostDevices ?? 0, replaced: (window.__devicesRequested ?? 0) - (window.__devicesAtLoss ?? 0) }))
      if (lost === 0) return 'no renderer was lost'
      if (replaced === 0) return `the page lost ${lost} devices and requested none after, so no renderer recovered`
      return (await presentationOf(page)) === 'scene' ? null : 'the card did not return to the scene after the loss'
    },
  },
]

async function runCase(port, engine, testCase) {
  const refusals = []
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const opened = await openBench(port, engine)
    const { page, pageErrors } = opened
    try {
      await testCase.before?.(page)
      // The loss case keeps the page errors raised before it loses the
      // renderer; the loss's own errors are expected.
      let errorsBeforeLoss = null
      const result = await testCase.run(page, (action, settleMs) => recordBand(opened, action, settleMs, testCase.control === true), () => { errorsBeforeLoss = pageErrors.length })
      const late = (await testCase.after?.(page)) ?? (result.unverified ? null : testCase.recorded?.(result)) ?? null
      const errors = errorsBeforeLoss === null ? [...pageErrors] : pageErrors.slice(0, errorsBeforeLoss)
      // A ground image, a failed check or a page error is a result even in an
      // incomplete recording; only a recording that saw none of them and
      // skipped a page frame is retried.
      if (result.groundImages > 0 || late !== null || errors.length > 0 || !result.unverified) return { ...result, late, errors }
      refusals.push(`attempt ${attempt}: ${result.unverified}`)
      console.warn(`  ${engine} · ${testCase.name}: attempt ${attempt} unverified: ${result.unverified}`)
    } finally {
      await opened.bench.close()
    }
  }
  return { unverified: `no verified recording in ${ATTEMPTS} attempts: ${refusals.join('; ')}` }
}

// ── run ────────────────────────────────────────────────────────────────

try {
  browser = await RECORDER.launch([
    ...WEBGPU_CHROME_ARGS,
    '--enable-features=CanvasDrawElement',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
  ], HEADED)
  console.log(`finish-body: recording with ${RECORDER.name}`)
  server = await createServer({ root: labRoot, logLevel: 'warn', server: { port: 0 } })
  await server.listen()
  const port = server.config.server.port ?? server.httpServer.address().port

  for (const engine of ENGINES) {
    console.log(`\n  ${engine}`)
    for (const testCase of CASES) {
      current = `${engine} · ${testCase.name}`
      const result = await runCase(port, engine, testCase)
      const shown = `${result.groundImages ?? '?'} of ${result.images ?? '?'} images show the ground (worst band ${((result.worst ?? 0) * 100).toFixed(1)}%)`
      console.log(`    ${testCase.name}: ${shown}${result.unverified ? ` · unverified: ${result.unverified}` : ''}`)
      const failures = []
      if (testCase.control) {
        if (!(result.groundImages > 0)) failures.push("the control's one-frame ground patch was not seen")
      } else {
        if (result.groundImages > 0) failures.push(shown)
        else if (result.unverified) failures.push(result.unverified)
        if (result.late) failures.push(result.late)
      }
      if (result.errors?.length) failures.push(`page error ${result.errors[0]}`)
      record(current, failures)
    }
    current = `${engine} · clicks through the scene`
    const opened = await openBench(port, engine)
    const clicks = await clickThroughScene(opened.page).finally(() => opened.bench.close())
    console.log(`    clicks through the scene: ${clicks.failures.length === 0 ? 'ok' : clicks.failures.join('; ')} ${JSON.stringify(clicks.observed)}`)
    record(current, [...clicks.failures, ...opened.pageErrors.slice(0, 1).map((error) => `page error ${error}`)])
  }
} catch (error) {
  cases.push({ label: current, failure: failureOf(error) })
  throw error
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
  writeFaultReport(FAULT, cases)
}

if (problems.length) {
  console.error(`\nfinish-body: FAIL\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
console.log('\nfinish-body: ok')
