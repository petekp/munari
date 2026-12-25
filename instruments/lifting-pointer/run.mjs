// lifting-pointer gate — retained input, hover, and scene lifetime across
// presentation changes. Decision #33 requires real clicks and native hover
// during preparation. The original two-copy regression is historical; the
// current fixture records one button and its presentation at each event.
//
// Rest and scene clicks are liveness controls. Native-versus-relayed event
// delivery is measured separately by the native-pointer gate.
// It also presses content as a landing ends (landingPress.mjs). A failure that
// starts "apparatus:" is a setup failure, and does not count as catching a fault.
// The check that a click passes the inert scene to the parked copy runs only on
// HTML-in-canvas.
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { writeFaultReport } from '../faultReport.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { sourcePatches } from './sourcePatches.mjs'
import { faultGate } from './faults.mjs'
import { clickBeforeNextFrame, clickBeforeNextFrameFailure, landingPressFailure, pressAcrossLanding, steadyClicksFailure } from './landingPress.mjs'
import { armHardDeadline } from '../hardDeadline.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')

const chromePath = findChrome()

const strict = process.env.STRICT_CAPABILITY === '1'
// `--snapdom-scrolled` runs the same laws on the snapDOM engine in a
// scrolled page, where its parked host rests off the viewport.
// snapDOM needs no drawElementImage, so that run does not require it.
const snapdom = process.argv.includes('--snapdom-scrolled')
const query = snapdom ? 'engine=snapdom&scroll=240' : ''
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// LIFT_PRESS_FAULT names a fault to serve the library with (faults.mjs).
const fault = process.env.LIFT_PRESS_FAULT || null
if (fault && !Object.hasOwn(faultGate.faults, fault)) throw new Error(`LIFT_PRESS_FAULT must be one of ${Object.keys(faultGate.faults).join(', ')}, not ${fault}`)

function skip(reason) {
  const msg = `lifting-pointer gate SKIPPED: ${reason}`
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${msg}` : msg)
  process.exit(strict ? 1 : 0)
}

if (!chromePath) skip('no Chrome executable found (set CHROME_PATH)')

let browser
let server
const cases = []
const failures = []
const deadline = armHardDeadline(import.meta.url)

try {
  browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--enable-features=CanvasDrawElement',
      '--enable-unsafe-swiftshader',
      // The idle-zero pair: a throttled renderer would stretch the lifting
      // window and misdate every click relative to the phase timeline.
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
  })
  const cap = await browser.newPage()
  const capable = await cap.evaluate(
    () => 'drawElementImage' in document.createElement('canvas').getContext('2d'),
  )
  await cap.close()
  if (!capable && !snapdom) skip(`Chrome at ${chromePath} has no drawElementImage`)

  server = await createServer({
    configFile: false,
    root: here,
    logLevel: 'warn',
    plugins: [sourcePatchPlugin('lifting-pointer', sourcePatches, () => ({ fault }))],
    resolve: {
      alias: {
        '@petepetrash/munari/style.css': path.join(repoRoot, 'packages', 'react', 'src', 'style.css'),
        '@munari/core': path.join(repoRoot, 'packages', 'core', 'src', 'index.ts'),
        '@petepetrash/munari/snapdom': path.join(repoRoot, 'packages', 'react', 'src', 'snapdom.ts'),
        '@petepetrash/munari/advanced': path.join(repoRoot, 'packages', 'react', 'src', 'advanced.ts'),
        '@petepetrash/munari/gpu': path.join(repoRoot, 'packages', 'react', 'src', 'gpu.ts'),
        '@petepetrash/munari': path.join(repoRoot, 'packages', 'react', 'src', 'index.ts'),
      },
    },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot, here] } },
  })
  await server.listen()
  const port = server.config.server.port ?? server.httpServer.address().port

  const page = await browser.newPage()
  const pageProblems = []
  page.on('pageerror', (err) => pageProblems.push(String(err)))
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text()))
      pageProblems.push(m.text())
  })

  // An initially selected Surface must tolerate the separate R3F root's
  // first commit; it cannot require the user to mount the canvas earlier.
  await page.goto(`http://127.0.0.1:${port}/?initial=scene&${query}`, { waitUntil: 'load' })
  await page.waitForFunction(
    () => window.__probe?.state.presentation === 'scene' && !window.__probe.state.isTransitioning,
    { timeout: 15_000 },
  )
  await page.goto(`http://127.0.0.1:${port}/?${query}`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__probe?.ready === true, { timeout: 15_000 })
  if (!snapdom && !(await page.evaluate(() => window.__probe.capable)))
    throw new Error('page reports drawElementImage absent after probe said present')

  const center = await page.evaluate(() => window.__probe.buttonCenter())
  if (!center) throw new Error('no page button to aim at')

  const clickCount = () => page.evaluate(() => window.__probe.clicks.length)
  const lastClick = () => page.evaluate(() => window.__probe.clicks[window.__probe.clicks.length - 1] ?? null)
  const stateNow = () => page.evaluate(() => window.__probe.state)
  const waitForView = (view) =>
    page.waitForFunction(
      (v) => window.__probe.state.presentation === v && !window.__probe.state.isTransitioning,
      { timeout: 15_000 },
      view,
    )

  const clickAndRecord = async (label) => {
    const before = await clickCount()
    await page.mouse.click(center.x, center.y)
    await sleep(120)
    const after = await clickCount()
    if (after - before > 1) throw new Error(`${label}: one click was delivered ${after - before} times`)
    const rec = after > before ? await lastClick() : null
    return { label, heardBy: rec ? rec.presentationAtClick : 'nobody', record: rec }
  }

  const results = []
  let holdClick = null

  // ── baseline: at rest, the page copy must hear a real click ──────────
  results.push(await clickAndRecord('rest (page phase)'))
  if (await page.evaluate(() => window.__probe.scene.active !== 0)) {
    throw new Error('the custom scene is mounted before a canvas request')
  }

  // ── lifting: one fresh crossing per offset ────────────────────────────
  // 550, not 600: the fixture holds each lift 700ms and the click itself costs a mouse
  // move plus dispatch, so the last trial needs real margin or a slow CI
  // runner lands it in the gl phase and fails the gate on timing alone.
  for (const offsetMs of [100, 350, 550]) {
    await page.evaluate(() => window.__probe.setRenderIn('scene'))
    await sleep(offsetMs)
    const st = await stateNow()
    const r = await clickAndRecord(`lifting +${offsetMs}ms`)
    r.phaseAtClick = st
    results.push(r)
    await waitForView('scene')
    if (offsetMs === 100) {
      // ── gl-phase baseline, once: the parked copy must hear the relay ──
      results.push(await clickAndRecord('gl phase'))
      // A real click on the parked copy of the `pointerEvents="none"` hold part.
      const hold = await page.evaluate(() => window.__probe.partCenter('hold'))
      if (hold) {
        await page.evaluate(() => { window.__probe.lastDown = '' })
        await page.mouse.click(hold.x, hold.y)
        holdClick = await page.evaluate(() => window.__probe.lastDown)
      }
    }
    await page.evaluate(() => window.__probe.setRenderIn('page'))
    await waitForView('page')
    await page.waitForFunction(() => window.__probe.scene.active === 0, { timeout: 5_000 })
  }

  // ── a press held across the move of the live content ─────────────────
  // While the page still shows, a lift moves the live content into its
  // capture root once the scene's part is published, if the content holds
  // focus (sourceNeedsLiveNode). The press below starts before the lift and
  // holds until 150 ms after the scene mounts, so the move is due while it is
  // down; the release must still click the page copy, and the move must follow
  // the release within a task, which shows the press was what held it
  // (surfaceContentPress.ts).
  const inCaptureRoot = () => page.evaluate(() => Boolean(document.getElementById('btn')?.closest('[data-munari-instance="source"]')))
  const sceneMounted = () => page.evaluate(() => window.__probe.scene.active > 0)
  const PRESS_AFTER_MOUNT_MS = Number(process.env.LP_PRESS_AFTER_MOUNT_MS ?? 150)
  const pressAcross = { heardBy: 'nobody', movedDuringPress: false, dueMs: null, releasePresentation: null, moveAfterReleaseMs: null, sceneAfterRequestMs: null }
  {
    await page.evaluate(() => document.getElementById('btn').focus())
    const before = await clickCount()
    await page.mouse.move(center.x, center.y)
    await page.mouse.down()
    const t0 = Date.now()
    await page.evaluate(() => window.__probe.setRenderIn('scene'))
    let dueAt = null
    while (Date.now() - t0 < 5_000) {
      if (await inCaptureRoot()) pressAcross.movedDuringPress = true
      if (dueAt === null && (await sceneMounted())) dueAt = Date.now()
      if (dueAt !== null && Date.now() - dueAt >= PRESS_AFTER_MOUNT_MS) break
      await sleep(10)
    }
    pressAcross.dueMs = dueAt === null ? null : dueAt - t0
    pressAcross.releasePresentation = (await stateNow()).presentation
    await page.mouse.up()
    const released = Date.now()
    while (Date.now() - released < 1_000 && !(await inCaptureRoot())) await sleep(5)
    if (await inCaptureRoot()) pressAcross.moveAfterReleaseMs = Date.now() - released
    await sleep(120)
    const after = await clickCount()
    if (after > before) pressAcross.heardBy = (await lastClick()).presentationAtClick
    await waitForView('scene')
    pressAcross.sceneAfterRequestMs = Date.now() - t0
    await page.evaluate(() => window.__probe.setRenderIn('page'))
    await waitForView('page')
    await page.waitForFunction(() => window.__probe.scene.active === 0, { timeout: 5_000 })
  }

  // ── hover during lifting: does the visible copy show feedback? ───────
  await page.mouse.move(center.x - 200, center.y - 120)
  await sleep(100)
  await page.evaluate(() => window.__probe.setRenderIn('scene'))
  await sleep(250)
  await page.mouse.move(center.x, center.y, { steps: 4 })
  await sleep(150)
  const hoverLifting = await page.evaluate(() => ({
    ...window.__probe.hoverState(),
    state: window.__probe.state,
    canvasSolid: window.__probe.canvasSolid(),
  }))
  await waitForView('scene')
  await sleep(100)
  const hoverGl = await page.evaluate(() => window.__probe.hoverState())

  // Explicit presentation choices must not strand the managed scene or
  // leave an invisible page copy interactive after its presentation stops.
  const policies = []
  for (const requested of ['page', 'scene']) {
    await page.evaluate((value) => window.__probe.setRenderIn(value), requested)
    await waitForView(requested)
    if (requested === 'page') {
      await page.waitForFunction(() => window.__probe.scene.active === 0, { timeout: 5_000 })
    } else {
      // A static mounted presenter is not a reason to promote a demand
      // canvas forever. Observe a quiet interval after its motion settles.
      await page.waitForFunction(
        () => performance.now() - window.__probe.scene.lastFrameAt >= 150,
        { timeout: 5_000 },
      )
    }
    policies.push(await page.evaluate((value) => ({
      requested: value,
      presentation: window.__probe.state.presentation,
      pageVisible: window.__probe.pageVisible(),
      sceneActive: window.__probe.scene.active,
    }), requested))
  }
  await page.evaluate(() => window.__probe.setRenderIn('page'))
  await waitForView('page')
  await page.waitForFunction(() => window.__probe.scene.active === 0, { timeout: 5_000 })
  const framesAtRelease = await page.evaluate(() => window.__probe.scene.frames)
  await sleep(150)
  const framesAfterRelease = await page.evaluate(() => window.__probe.scene.frames)

  // ── a press held across a landing, on each binding ───────────────────
  const landingPresses = []
  for (const [name, binding] of [['three.js', 'three'], ['/gpu', 'gpu']]) {
    const url = `http://127.0.0.1:${port}/landing.html?binding=${binding}${snapdom ? '&engine=snapdom' : ''}`
    landingPresses.push({ name, seen: await pressAcrossLanding(browser, url), next: await clickBeforeNextFrame(browser, `${url}&route=relay`) })
  }

  // ── report ────────────────────────────────────────────────────────────
  console.log(`\nlifting-pointer gate${query ? ` (${query})` : ''} — who heard the click:`)
  for (const r of results) {
    const extra = r.record
      ? ` (presentation=${r.record.state.presentation}, isTransitioning=${r.record.state.isTransitioning},` +
        ` canvasSolid=${r.record.canvasSolid}, pageVisible=${r.record.pageVisible})`
      : ''
    console.log(`  ${r.label.padEnd(20)} → ${r.heardBy}${extra}`)
  }
  console.log('\npress across the move:', JSON.stringify(pressAcross))
  for (const { name, seen, next } of landingPresses) {
    console.log(`press across the landing, ${name}:`, JSON.stringify(seen))
    console.log(`click before the next frame, ${name}:`, JSON.stringify(next))
  }
  console.log('hover during lifting:', JSON.stringify(hoverLifting))
  console.log('hover during gl:     ', JSON.stringify(hoverGl))
  console.log('presentation choices:', JSON.stringify(policies))
  console.log('scene frames after release:', framesAfterRelease - framesAtRelease)
  console.log('real click on the no-input part\'s parked copy reached:', holdClick ?? 'not run, the copy rests outside the viewport')

  // ── the contract: input follows the eye (decisions.md #33) ────────────
  // Each case reports its failure, or null, for faultReport.mjs.
  const fail = (label, failure) => {
    cases.push({ label, failure })
    if (failure) failures.push(`${label}: ${failure}`)
  }
  fail('page errors', pageProblems.length ? pageProblems.join('; ') : null)
  const rest = results.find((r) => r.label.startsWith('rest'))
  const gl = results.find((r) => r.label === 'gl phase')
  fail('rest', rest?.heardBy === 'page' ? null : 'APPARATUS FAILURE: a click at rest did not reach the page copy')
  fail('gl phase', gl?.heardBy === 'scene' ? null : 'APPARATUS FAILURE: a click in the gl phase did not reach the parked copy')
  for (const policy of policies) {
    const needsPage = policy.requested === 'page'
    const needsScene = policy.requested === 'scene'
    const problems = []
    if (policy.pageVisible !== needsPage) problems.push('wrong page visibility')
    if (policy.sceneActive !== Number(needsScene)) problems.push('wrong scene lifetime')
    fail(`choice ${policy.requested}`, problems.join(', ') || null)
  }
  fail('scene release', framesAfterRelease !== framesAtRelease ? 'custom scene kept receiving frames after release' : null)
  for (const r of results.filter((x) => x.label.startsWith('lifting'))) {
    fail(r.label, r.heardBy === 'page' ? null : `heard by ${r.heardBy}, the presented page copy must hear it`)
  }
  fail('press across the move',
    pressAcross.dueMs === null ? 'apparatus: the scene never mounted during the press'
    : pressAcross.releasePresentation !== 'page' ? `apparatus: the press outlasted the page phase (${pressAcross.releasePresentation} at release)`
    : pressAcross.movedDuringPress ? `the live content moved while the press was down, and its click was heard by ${pressAcross.heardBy}`
    : pressAcross.heardBy !== 'page' ? `the click was heard by ${pressAcross.heardBy}, the presented page copy must hear it`
    : pressAcross.moveAfterReleaseMs === null ? 'the live content never moved after the release'
    : pressAcross.moveAfterReleaseMs > 100 ? `apparatus: the content moved ${pressAcross.moveAfterReleaseMs} ms after the release, so the move was not due during the press`
    : null)
  for (const { name, seen, next } of landingPresses) {
    fail(`press across the landing, ${name}`, landingPressFailure(seen))
    fail(`click before the next frame, ${name}`, clickBeforeNextFrameFailure(next))
    // Under press-ignores-landing a landing may fall inside any press, so it may
    // take a steady click too: the held press judges that rule (faults.mjs).
    if (fault !== 'press-ignores-landing') fail(`steady clicks across the landing, ${name}`, steadyClicksFailure(seen))
  }
  fail('lifting hover',
    !(hoverLifting.state.presentation === 'page' && hoverLifting.state.isTransitioning) ? 'the sample missed the lifting window — timing apparatus problem'
    : hoverLifting.realHover !== true ? 'the visible page copy shows no real :hover'
    : null)
  fail('gl hover', hoverGl.dataHover !== true ? 'the source copy shows real :hover but no data-hover twin' : null)
  // A parked copy takes real clicks only while something takes input from it
  // (`surfacePointerOwnership.ts`). The snapDOM engine parks outside the
  // viewport, so only the HTML-in-canvas run can reach the copy.
  fail('hold part',
    !snapdom && holdClick === null ? 'apparatus: the hold part\'s parked copy rests outside the viewport'
    : holdClick === 'hold' ? 'a real click landed in the parked copy of a pointerEvents="none" part'
    : null)
  if (failures.length) {
    console.error('\nlifting-pointer gate FAILED:')
    for (const f of failures) console.error(`  ${f}`)
    process.exitCode = 1
  } else console.log('\nlifting-pointer gate PASSED')
} catch (error) {
  failures.push(String(error))
  console.error(error)
  process.exitCode = 1
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}
writeFaultReport(fault, cases)
