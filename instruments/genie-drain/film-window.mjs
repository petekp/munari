// film-window — does one film source survive repeated handoffs?
//
// The film has one decoder and one canvas. The canvas is visible in the DOM
// at rest and is the CanvasTexture source in flight. This gate uses the
// controller's DOM data attributes and Chrome's composited output. It checks
// identity, frame progress, media continuity, visual coverage, and landings
// across enough round trips to expose a later-cycle race.
//
// ── recording ───────────────────────────────────────────────────────────
//
// The baseline, each minimize, each restore and the context loss record one
// at a time through platformRecorder (BeginFrame control on Linux, a PNG
// screencast with a page clock strip on macOS). An image counts only when its
// clock strip names the page frame it shows, and each recording must show every
// page frame from the one before its drive to the one after it, or it is
// refused (recordPageFrames.mjs). A refused baseline is recorded again; a
// refused minimize or restore is undone, unrecorded, and recorded again, its
// probes and samples relabelled so the receipt laws read only the kept one; a
// refused context loss loads a fresh page and runs the whole gate again, since
// a lost renderer cannot be lost twice. Each is tried RECORD_ATTEMPTS times.
//
// Each image is paired with the page's own sample of the same page frame: the
// rAF sampler stores document.timeline's time, and the clock's timeOf gives the
// time of the frame an image shows. The raw screencast this gate used before
// 2026-12-12 paired images by screencast timestamp, within 85 ms (270 ms at 6x
// CPU), and checked no page-frame coverage, so a one-frame hole in a frame
// Chrome sent no image of passed. The film rectangle must start below the page
// clock strip (CLOCK_CLEAR_Y).
//
// recordPageFrames.mjs owns the recordings and their coverage, filmPage.mjs
// the scene and its handoffs, filmSampler.mjs what the page records each
// frame, filmScorer.mjs how one image is read, filmReceipts.mjs the receipt
// laws, filmContextLoss.mjs the context-loss verdict, and this file the drives
// and the other verdicts.
//
//   npm run gate:genie-film  (on Linux, CHROME_HEADLESS_SHELL names chrome-headless-shell)
//   GENIE_FILM_FAULT=drop-frame  records no image of one page frame of the first minimize, which must fail the gate
//   GENIE_FILM_FAULT=hole-at-wall  hides the overlay for one page frame at the first minimize's wall, which must fail the gate
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { platformRecorder } from '../handoff-fidelity/recorders.mjs'
import { CLOCK_CLEAR_Y, recordPageFrames, recordWithRetries } from '../recordPageFrames.mjs'
import { judgeContextLoss } from './filmContextLoss.mjs'
import { checkProtocol } from './filmReceipts.mjs'
import { createFilmScorer } from './filmScorer.mjs'
import { handoff, minimizeLamp, openFilmPage, pressKey, setPhase, WIN } from './filmPage.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const labRoot = path.join(here, '..', '..', 'apps', 'lab')

// The ordinary gate is a short deterministic contract. The 24-round, 6x CPU
// stress run lives in film-window-soak.mjs so a soak does not sit on every
// implementation's critical path.
const ROUNDS = Number(process.env.ROUNDS || 2)
const SLOWCPU = Number(process.env.SLOWCPU ?? 1)
const CHECK_CONTEXT_PIXELS = process.env.CHECK_CONTEXT_PIXELS === '1'
const POUR_AT_WALL = 0.025
// An image is compared with the page's film samples from this many page frames
// either side of the frame it shows: the renderer draws the film texture it
// uploaded in an earlier frame, and the film canvas can be redrawn after the
// sampler reads it. A desk-colored hole still cannot match any of the moving
// film samples.
const SOURCE_WINDOW_FRAMES = 5
const SCREEN_DARK_LUMA = 20
const SCREEN_DARK_MAX = 0.72
const MIN_BASELINE_FRAMES = 2
const MIN_BOUNDARY_FRAMES = 1
// Page frames recorded past a drive's last one, so the recording holds an
// image of that frame or a later one, which the page-frame span check needs
// (requirePageFrameSpan); the same count shadow-travels records.
const FRAMES_AFTER = 4
const FAULT = process.env.GENIE_FILM_FAULT
if (FAULT && FAULT !== 'drop-frame' && FAULT !== 'hole-at-wall')
  throw new Error('GENIE_FILM_FAULT must be drop-frame or hole-at-wall')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

if (!Number.isInteger(ROUNDS) || ROUNDS < 1) {
  throw new Error(`film-window: ROUNDS must be a positive integer, got ${ROUNDS}`)
}

let browser
let server
let exitCode = 0
const problems = []
const recorder = platformRecorder()
const DEADLINE_MS = Number(process.env.DEADLINE_MS ?? 90_000)
if (!Number.isFinite(DEADLINE_MS) || DEADLINE_MS <= 0) {
  throw new Error(`film-window: DEADLINE_MS must be positive, got ${DEADLINE_MS}`)
}
const deadline = setTimeout(() => {
  console.error(`film-window: hard ${Math.round(DEADLINE_MS / 1000)}s deadline hit`)
  process.exit(1)
}, DEADLINE_MS)

// The throttle stresses the scene during each drive. Every recorded image is
// decoded in this same page afterwards, so leaving 6x on would tax the
// measurement rather than the thing being measured: 8 rounds once took 106 s,
// about 8 s of it decoding per round (2026-08-17).
const throttle = (session, rate) =>
  SLOWCPU > 1 ? session.cdp.send('Emulation.setCPUThrottlingRate', { rate }) : Promise.resolve()

// ── recordings ───────────────────────────────────────────────────────────

// A soak records about fifty drives; their scored rows are kept, their images are not.
const withoutImages = ({ capture: _images, ...leg }) => leg

/** Records one drive; the throttle covers the drive only. */
function recordDrive(session, phase, drive) {
  return recordPageFrames(session.opened, {
    framesAfter: FRAMES_AFTER,
    dropMiddlePageFrame: FAULT === 'drop-frame' && phase === 'minimize:0',
    pageErrors: session.pageErrors,
    drive: async () => {
      await throttle(session, SLOWCPU)
      try {
        return await drive()
      } finally {
        await throttle(session, 1)
      }
    },
    scorerFor: () => ({
      context: { windowFrames: SOURCE_WINDOW_FRAMES, darkLuma: SCREEN_DARK_LUMA, clockClearY: CLOCK_CLEAR_Y },
      createScorer: createFilmScorer,
    }),
  })
}

/**
 * Records `drive` in `phase`, retrying a refused recording. Before a retry the
 * refused attempt's samples and probes are relabelled, so the receipt laws
 * read only the kept attempt, and `undo` puts the window back.
 */
async function recordLeg(session, phase, drive, undo) {
  let attempt = 0
  const { value, refusals } = await recordWithRetries(`film-window ${phase}`, async () => {
    attempt++
    if (attempt > 1) {
      await session.page.evaluate((from, to) => {
        const gate = window.__filmWindowGate
        for (const list of [gate.trace, gate.changes, gate.events, gate.probes, gate.identityFaults])
          for (const entry of list) if (entry.phase === from) entry.phase = to
        if (gate.hole === 'done') gate.hole = 'armed'
      }, phase, `${phase} refused ${attempt - 1}`)
      await undo?.(`${phase} undo ${attempt - 1}`)
    }
    return recordDrive(session, phase, drive)
  })
  return { ...withoutImages(value), refusals }
}

/** Opens a fresh page and records the baseline, every cycle and the context loss on it. */
async function runOnFreshPage(port) {
  const session = await openFilmPage(await recorder.openPage(browser), port, FAULT === 'hole-at-wall')
  const { page } = session
  try {
    const legs = []
    // Establish the normal DOM canvas-to-screen error before a handoff.
    legs.push(await recordLeg(session, 'baseline', async () => {
      await setPhase(page, 'baseline')
      await sleep(450)
      await setPhase(page, 'idle')
    }))

    const cycles = []
    for (let cycle = 0; cycle < ROUNDS; cycle++) {
      const downPhase = `minimize:${cycle}`
      const down = await recordLeg(
        session,
        downPhase,
        () => handoff(page, downPhase, true, `cycle ${cycle + 1} minimize`),
        (phase) => handoff(page, phase, false, `cycle ${cycle + 1} minimize undo`),
      )
      const upPhase = `restore:${cycle}`
      const up = await recordLeg(
        session,
        upPhase,
        () => handoff(page, upPhase, false, `cycle ${cycle + 1} restore`),
        (phase) => handoff(page, phase, true, `cycle ${cycle + 1} restore undo`),
      )
      legs.push(down, up)
      cycles.push({
        cycle,
        downPhase,
        downStart: down.driven.start,
        downEnd: down.driven.end,
        upPhase,
        upStart: up.driven.start,
        upEnd: up.driven.end,
      })
    }

    // Post-commit invalidation: once the renderer owns the film, lose its GPU
    // device (or its WebGL 2 context on the fallback).
    // The native canvas must return without waiting for another renderer draw.
    // A renderer can be lost once per page, so a refused recording of this
    // throws IncompleteScreencastError to the caller, which runs a fresh page.
    const contextLossPhase = 'context-loss'
    const lossLeg = await recordDrive(session, contextLossPhase, async () => {
      await setPhase(page, contextLossPhase)
      await pressKey(page, minimizeLamp, 'context-loss minimize')
      await page.waitForFunction(
        (win) => {
          const pageRoot = document.querySelector('.gen-page')
          const slot = document.querySelector(`.gen-slot[data-win="${win}"]`)
          return (
            pageRoot?.dataset.genieFilmShown === 'true' &&
            pageRoot?.dataset.genieFilmDirection === 'minimizing' &&
            slot?.dataset.away === 'true'
          )
        },
        { timeout: 10_000 },
        WIN,
      )
      const start = Date.now()
      session.lossCaused = true
      const supported = await page.evaluate(() => {
        const devices = window.__losableDevices
        if (devices.length) {
          for (const { device, lose } of devices) {
            lose({ reason: 'unknown', message: 'film-window probe' })
            queueMicrotask(() => device.destroy())
          }
          return true
        }
        const canvas = document.querySelector('.gen-overlay canvas')
        if (!(canvas instanceof HTMLCanvasElement)) return false
        const extension = canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')
        if (!extension) return false
        extension.loseContext()
        return true
      })
      if (supported) {
        await page.waitForFunction(
          (win) => {
            const pageRoot = document.querySelector('.gen-page')
            const slot = document.querySelector(`.gen-slot[data-win="${win}"]`)
            const tile = document.querySelector(`.gen-tile[data-win="${win}"]`)
            const canvas = [...document.querySelectorAll('[data-genie-film-role="canvas"]')].find(node => !node.closest('[data-munari-snapshot]'))
            return (
              pageRoot?.dataset.genieFilmDirection === undefined &&
              slot?.dataset.away !== 'true' &&
              tile?.dataset.filled === 'false' &&
              canvas?.dataset.genieFilmFrozen === 'false'
            )
          },
          { timeout: 3000 },
          WIN,
        )
      }
      const end = Date.now()
      await sleep(250)
      await setPhase(page, 'idle')
      return { phase: contextLossPhase, supported, start, end }
    })
    legs.push({ ...withoutImages(lossLeg), refusals: 0 })

    await page.evaluate(() => {
      window.__filmWindowGate.stopped = true
    })
    const evidence = await page.evaluate(() => {
      const gate = window.__filmWindowGate
      const last = gate.trace.at(-1)
      return {
        trace: gate.trace,
        changes: gate.changes,
        events: gate.events,
        probes: gate.probes,
        identityFaults: gate.identityFaults,
        holeFrameTime: gate.holeFrameTime ?? null,
        final: last,
      }
    })
    return { legs, cycles, contextLoss: lossLeg.driven, evidence, pageErrors: session.pageErrors }
  } finally {
    await session.opened.close()
  }
}

try {
  browser = await recorder.launch([
    ...WEBGPU_CHROME_ARGS,
    '--enable-features=CanvasDrawElement',
    '--disable-renderer-backgrounding',
    '--autoplay-policy=no-user-gesture-required',
    ...(process.env.CI ? ['--no-sandbox'] : []),
  ])
  server = await createServer({ root: labRoot, logLevel: 'warn', server: { port: 0 } })
  await server.listen()
  const port = server.config.server.port ?? server.httpServer.address().port

  const { value: run, refusals: pageRefusals } = await recordWithRetries('film-window', () => runOnFreshPage(port))
  const { legs, cycles, contextLoss, evidence, pageErrors } = run
  const refusals = pageRefusals + legs.reduce((sum, leg) => sum + leg.refusals, 0)
  const coveredFrames = legs.reduce((sum, leg) => sum + leg.endFrame - leg.startFrame + 1, 0)
  const recorded = legs.flatMap((leg) => leg.rows.map((row) => ({ pageFrame: row.pageFrame, ...row.value })))
  const measuredScreens = recorded.filter((frame) => frame.state)
  const unpairedFrames = recorded.filter((frame) => !frame.state)
  if (unpairedFrames.length) {
    problems.push(`${unpairedFrames.length} recorded images had no sample of the page frame they show; visual result is unverified`)
  }
  const percentile = (values, p) => {
    if (!values.length) return NaN
    const ordered = [...values].sort((a, b) => a - b)
    return ordered[Math.min(ordered.length - 1, Math.floor(ordered.length * p))]
  }
  const baseline = measuredScreens.filter((frame) => frame.phase === 'baseline')
  const baselineP95 = percentile(
    baseline.map((frame) => frame.sourceError),
    0.95,
  )
  // Sample timing sets a small non-zero baseline. A handoff frame may move by
  // a fraction of a pixel, but it may not look like the desk behind it.
  const visualErrorMax = Number.isFinite(baselineP95) ? Math.max(24, baselineP95 + 16) : 24
  const maxSourceOffset = Math.max(0, ...measuredScreens.map((frame) => Math.abs(frame.sourceOffset ?? 0)))

  if (baseline.length < MIN_BASELINE_FRAMES) {
    problems.push(`only ${baseline.length} baseline recorded images were sampled`)
  }
  if (!contextLoss.supported) problems.push('the Genie renderer has no device or WebGL context to lose')
  const holeKept = evidence.trace.some((row) => row.phase === 'minimize:0' && row.frameTime === evidence.holeFrameTime)
  if (FAULT === 'hole-at-wall' && !holeKept) {
    throw new Error('GENIE_FILM_FAULT=hole-at-wall hid the overlay in no frame of the kept minimize:0 recording')
  }

  const cycleRows = []
  for (const cycle of cycles) {
    const downTrace = evidence.trace.filter((row) => row.phase === cycle.downPhase)
    const upTrace = evidence.trace.filter((row) => row.phase === cycle.upPhase)
    const downFrames = measuredScreens.filter(
      (frame) =>
        frame.phase === cycle.downPhase &&
        frame.state.away &&
        !frame.state.filled &&
        frame.state.progress <= POUR_AT_WALL,
    )
    const upAirFrames = measuredScreens.filter(
      (frame) =>
        frame.phase === cycle.upPhase &&
        frame.state.away &&
        frame.state.filled &&
        frame.state.progress <= POUR_AT_WALL,
    )
    const upDomFrames = measuredScreens.filter(
      (frame) => frame.phase === cycle.upPhase && !frame.state.away && !frame.state.filled,
    )
    const boundaryFrames = [...downFrames, ...upAirFrames, ...upDomFrames]
    const badVisual = boundaryFrames.filter(
      (frame) => !Number.isFinite(frame.sourceError) || !Number.isFinite(frame.dark) || frame.sourceError > visualErrorMax || frame.dark > SCREEN_DARK_MAX,
    )
    const phaseChanges = evidence.changes.filter(
      (change) => change.phase === cycle.downPhase || change.phase === cycle.upPhase,
    )
    const frozeDown = phaseChanges.some(
      (change) =>
        change.phase === cycle.downPhase &&
        change.name === 'data-genie-film-frozen' &&
        change.next === 'true',
    )
    const resumedDown = phaseChanges.some(
      (change) =>
        change.phase === cycle.downPhase &&
        change.name === 'data-genie-film-frozen' &&
        change.next === 'false',
    )
    const frozeUp = phaseChanges.some(
      (change) =>
        change.phase === cycle.upPhase &&
        change.name === 'data-genie-film-frozen' &&
        change.next === 'true',
    )
    const resumedUp = phaseChanges.some(
      (change) =>
        change.phase === cycle.upPhase &&
        change.name === 'data-genie-film-frozen' &&
        change.next === 'false',
    )
    const downProtocol = checkProtocol(evidence.probes, cycle.downPhase, 'minimizing', 1)
    const upProtocol = checkProtocol(evidence.probes, cycle.upPhase, 'restoring', 0)
    const maxError = boundaryFrames.length
      ? Math.max(...boundaryFrames.map((frame) => frame.sourceError))
      : NaN
    const maxDark = boundaryFrames.length
      ? Math.max(...boundaryFrames.map((frame) => frame.dark))
      : NaN
    cycleRows.push({
      cycle: cycle.cycle + 1,
      downMs: cycle.downEnd - cycle.downStart,
      upMs: cycle.upEnd - cycle.upStart,
      downFrames: downFrames.length,
      upAirFrames: upAirFrames.length,
      upDomFrames: upDomFrames.length,
      maxError,
      maxDark,
      badVisual: badVisual.length,
      frozeDown,
      resumedDown,
      frozeUp,
      resumedUp,
      downProtocol,
      upProtocol,
      downLanded: downTrace.some((row) => row.filled && row.away),
      upLanded: upTrace.some((row) => !row.filled && !row.away),
    })

    if (downFrames.length < MIN_BOUNDARY_FRAMES) {
      problems.push(`cycle ${cycle.cycle + 1}: no recorded image covered the minimize handoff`)
    }
    if (upDomFrames.length < MIN_BOUNDARY_FRAMES) {
      problems.push(`cycle ${cycle.cycle + 1}: no recorded image covered the restored DOM canvas`)
    }
    if (upAirFrames.length < MIN_BOUNDARY_FRAMES) {
      problems.push(`cycle ${cycle.cycle + 1}: no recorded image covered the restoring scene`)
    }
    if (!frozeDown || !resumedDown || !frozeUp || !resumedUp) {
      problems.push(
        `cycle ${cycle.cycle + 1}: freeze/resume trace was incomplete ` +
          `(down ${frozeDown}/${resumedDown}, up ${frozeUp}/${resumedUp})`,
      )
    }
    if (!downProtocol.ok || !upProtocol.ok) {
      problems.push(
        `cycle ${cycle.cycle + 1}: receipt protocol was incomplete ` +
          `(down ${JSON.stringify(downProtocol)}, up ${JSON.stringify(upProtocol)})`,
      )
    }
    if (!cycleRows.at(-1).downLanded || !cycleRows.at(-1).upLanded) {
      problems.push(`cycle ${cycle.cycle + 1}: a landing state was not observed in the rAF trace`)
    }
    if (badVisual.length) {
      problems.push(
        `cycle ${cycle.cycle + 1}: ${badVisual.length} boundary recorded image(s) did not contain ` +
          `the source picture (worst MAE ${maxError.toFixed(1)}, dark ${(maxDark * 100).toFixed(0)}%)`,
      )
    }
  }

  const contextVerdict = judgeContextLoss({
    evidence,
    contextLoss,
    measuredScreens,
    visualErrorMax,
    darkMax: SCREEN_DARK_MAX,
    checkPixels: CHECK_CONTEXT_PIXELS,
  })
  if (contextVerdict.problem) problems.push(contextVerdict.problem)

  const generations = evidence.changes
    .filter((change) => change.name === 'data-genie-film-generation')
    .map((change) => ({ ...change, old: Number(change.old), next: Number(change.next) }))
  const badGenerations = generations.filter(
    (change) => !Number.isFinite(change.old) || !Number.isFinite(change.next) || change.next <= change.old,
  )
  const sourceIds = new Set(evidence.trace.map((row) => row.sourceId).filter(Boolean))
  const frameRows = evidence.trace.filter((row) => row.phase !== 'idle')
  const badIdentity = frameRows.filter(
    (row) =>
      row.decoderCount !== 1 ||
      row.canvasCount !== 1 ||
      !row.sameDecoder ||
      !row.sameCanvas,
  )
  const badSourceState = frameRows.filter((row) => !row.attached || !row.ready || row.error)
  const regressed = (key) => {
    let previous = -Infinity
    return frameRows.filter((row) => {
      const value = row[key]
      const bad = !Number.isFinite(value) || value < previous
      if (Number.isFinite(value)) previous = Math.max(previous, value)
      return bad
    })
  }
  const drawRegressions = regressed('drawCount')
  const presentedRegressions = regressed('presentedFrames')
  const unexpectedEvents = evidence.events.filter((event) => !event.automaticLoop)
  const loopEvents = evidence.events.filter((event) => event.automaticLoop)
  const loopClusters = []
  for (const event of loopEvents) {
    if (!loopClusters.length || event.t - loopClusters.at(-1) > 2000) loopClusters.push(event.t)
  }
  const loopWraps = loopClusters.length
  const outsideLoopWindow = (row) =>
    loopEvents.every((event) => Math.abs(row.t - event.t) > 1500)
  const badPlayback = frameRows.filter(
    (row) => (row.paused || row.readyState < 2) && outsideLoopWindow(row),
  )
  const staleReceipts = evidence.probes.filter(
    (probe) =>
      (probe.type === 'receipt' || probe.type === 'accept' || probe.type === 'present') &&
      !sourceIds.has(String(probe.receipt.frame.sourceId)),
  )

  if (sourceIds.size !== 1) problems.push(`saw ${sourceIds.size} film source IDs: ${[...sourceIds].join(', ')}`)
  if (evidence.identityFaults.length) {
    problems.push(`${evidence.identityFaults.length} DOM mutation(s) replaced or detached the decoder/canvas`)
  }
  if (badIdentity.length) problems.push(`${badIdentity.length} rAF samples changed decoder/canvas identity`)
  if (badSourceState.length) problems.push(`${badSourceState.length} rAF samples had an invalid source state`)
  if (badPlayback.length) problems.push(`${badPlayback.length} rAF samples had a playback fault outside a native loop`)
  if (badGenerations.length) problems.push(`${badGenerations.length} generation changes were not monotonic`)
  if (!generations.length) problems.push('no generation changes were observed')
  if (drawRegressions.length) problems.push(`${drawRegressions.length} draw-count samples moved backward`)
  if (presentedRegressions.length) {
    problems.push(`${presentedRegressions.length} presented-frame samples moved backward`)
  }
  if (staleReceipts.length) problems.push(`${staleReceipts.length} draw receipt(s) named a stale source`)
  if (unexpectedEvents.length) {
    problems.push(
      `decoder emitted ${unexpectedEvents.map((event) => `${event.type}@${event.phase}`).join(', ')}`,
    )
  }
  if (pageErrors.length) problems.push(`${pageErrors.length} page/console error(s): ${pageErrors.join(' | ')}`)

  const first = frameRows[0]
  const last = evidence.final
  const identityOk = evidence.identityFaults.length === 0 && badIdentity.length === 0
  console.log(`\n  ${ROUNDS} film minimize/restore cycles (${SLOWCPU}x CPU throttle)`)
  console.log(
    `    decoder nodes                    ${identityOk ? '1, same object for every sample' : 'FAILED identity/count check'}`,
  )
  console.log(
    `    source canvases                  ${identityOk ? '1, same object for every sample' : 'FAILED identity/count check'}`,
  )
  console.log(`    source ID                        ${[...sourceIds].join(', ') || 'missing'}`)
  console.log(
    `    generation                      ${first?.generation ?? 'n/a'} -> ${last?.generation ?? 'n/a'} ` +
      `(${generations.length} observed changes)`,
  )
  console.log(`    canvas draws                     ${first?.drawCount ?? 'n/a'} -> ${last?.drawCount ?? 'n/a'}`)
  console.log(
    `    presented video frames          ${first?.presentedFrames ?? 'n/a'} -> ${last?.presentedFrames ?? 'n/a'}`,
  )
  console.log(
    `    media interruptions             ${unexpectedEvents.length} ` +
      `(${loopWraps} native loop wrap(s) excluded)`,
  )
  console.log(`    recorded images judged          ${measuredScreens.length} in ${legs.length} recordings, page frames ${coveredFrames} covered, ${refusals} refused recordings`)
  console.log(`    source match offset             at most ${maxSourceOffset} page frame(s) (window ${SOURCE_WINDOW_FRAMES})`)
  console.log(
    `    normal DOM/source MAE p95        ${Number.isFinite(baselineP95) ? baselineP95.toFixed(1) : 'n/a'} ` +
      `(boundary limit ${Number.isFinite(visualErrorMax) ? visualErrorMax.toFixed(1) : 'n/a'})`,
  )
  console.log(
    `    context-loss fallback           ${contextVerdict.passed ? 'yes' : 'NO'} ` +
      `(${contextLoss.end - contextLoss.start}ms, ${contextVerdict.nativeFrames} native frame(s))`,
  )
  console.log('')
  console.table(
    cycleRows.map((row) => ({
      cycle: row.cycle,
      down_ms: row.downMs,
      up_ms: row.upMs,
      down_frames: row.downFrames,
      up_air_frames: row.upAirFrames,
      up_dom_frames: row.upDomFrames,
      worst_mae: Number.isFinite(row.maxError) ? row.maxError.toFixed(1) : 'n/a',
      darkest: Number.isFinite(row.maxDark) ? `${(row.maxDark * 100).toFixed(0)}%` : 'n/a',
      freeze: row.frozeDown && row.resumedDown && row.frozeUp && row.resumedUp ? 'yes' : 'NO',
      receipts: row.downProtocol.ok && row.upProtocol.ok ? 'yes' : 'NO',
      landed: row.downLanded && row.upLanded ? 'yes' : 'NO',
    })),
  )

  console.log(
    `film-window: ${
      problems.length === 0
        ? 'PASS — one decoder and one canvas crossed every handoff boundary without a blank or stale landing'
        : 'FAIL'
    }`,
  )
  for (const problem of problems) console.log(`  ${problem}`)
  for (const row of cycleRows.filter((row) => !row.downProtocol.ok || !row.upProtocol.ok)) {
    const phases = [`minimize:${row.cycle - 1}`, `restore:${row.cycle - 1}`]
    const critical = evidence.probes.filter(
      (probe) =>
        phases.includes(probe.phase) &&
        probe.type !== 'receipt' &&
        probe.type !== 'surface' &&
        probe.type !== 'flight' &&
        probe.type !== 'chrome',
    )
    console.log(`  cycle ${row.cycle} protocol trace: ${JSON.stringify(critical)}`)
  }
  console.log(`  draw-receipt tuples              ${evidence.probes.filter((probe) => probe.type === 'receipt').length}`)
  console.log(`  presentation-receipt tuples       ${evidence.probes.filter((probe) => probe.type === 'present').length}`)
  exitCode = problems.length ? 1 : 0
} catch (error) {
  exitCode = 1
  console.error(error?.stack || error)
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}

process.exitCode = exitCode
