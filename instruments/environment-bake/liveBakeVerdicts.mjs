// Live bake verdicts — what the live modes' records must show, as failure
// lines: the asked rate, the GPU share, rest after the changes stop, a
// throwing beforeBake, and where in a frame each bake falls.
//
// Ownership: environmentBakeLive.tsx and environmentBakeLiveGpu.tsx record;
// this module judges, and environmentBakeVerdicts.mjs dispatches each mode
// to it.

import { bakedJudgedFrames, FRAME_ORDER_MIN_BAKES, FRAME_ORDER_UNJUDGED_FRAMES } from './frameOrderWindow.mjs'
import { shareOverruns, shareSpentFraction } from './gpuShare.mjs'
import { of } from './recordEvents.mjs'

const WARMUP_MS = 500
const MEASURE_MS = 3000

export function liveRate(record, log, rate) {
  const inWindow = (event) => event.t >= WARMUP_MS && event.t < WARMUP_MS + MEASURE_MS
  const frames = of(record, 'frame').filter(inWindow).length / (MEASURE_MS / 1000)
  const bakes = of(record, 'bake').filter(inWindow).length / (MEASURE_MS / 1000)
  const expected = Math.min(rate, frames)
  log(`asked ${rate}/s: ${bakes.toFixed(2)} bakes/s at ${frames.toFixed(1)} frames/s, expected ${expected.toFixed(2)}`)
  if (frames < 20) return [`the canvas drew ${frames.toFixed(1)} frames/s, too few to measure a rate`]
  return Math.abs(bakes - expected) > 1 ? [`${bakes.toFixed(2)} bakes/s, expected ${expected.toFixed(2)} ±1`] : []
}

// Below this a third of the GPU fits in about two frames, and the spacing proves nothing.
const SHARE_SETUP_MS = 10
// A live bake draws the calibration bake's work, but the GPU's clock speed
// varies between bakes, so a bake is counted at this fraction of it.
const SHARE_CALIBRATION_MARGIN = 0.8
// Failures named in full before the rest are counted.
const SHARE_FAILURES_SHOWN = 3

export function liveGpu(record, log) {
  const samples = of(record, 'calibration').toSorted((a, b) => a.gpuMs - b.gpuMs)
  const calibration = samples.map((sample) => sample.gpuMs)
  const before = samples.filter((sample) => sample.phase === 'before')
  const after = samples.filter((sample) => sample.phase === 'after')
  const fastestOf = (phaseSamples) => phaseSamples.length > 0 ? `${phaseSamples[0].gpuMs.toFixed(1)} ms` : 'none'
  const starts = of(record, 'bake').map((event) => event.start).toSorted((a, b) => a - b)
  const floor = calibration.length > 0 ? calibration[0] : 0
  const fastest = samples[0]
  const stamped = fastest && fastest.passes !== null ? `, ${fastest.stampedPasses} of its ${fastest.passes} passes stamped` : ''
  const spacing = starts.slice(1).map((start, index) => start - starts[index])
  const spread = spacing.length > 0 ? `${Math.min(...spacing).toFixed(1)} to ${Math.max(...spacing).toFixed(1)} ms apart` : 'none apart'
  const spent = shareSpentFraction(starts, floor * SHARE_CALIBRATION_MARGIN)
  log(`three's bake ${floor.toFixed(1)} ms of GPU time at the fastest of ${calibration.length} (before the live bakes ${fastestOf(before)}, after ${fastestOf(after)})${stamped}; ${starts.length} bakes, ${spread}; the worst stretch spent ${spent.toFixed(2)} of what its share and one burst allow`)
  if (before.length < 3 || after.length < 3) return [`${before.length} calibration bakes before the live bakes and ${after.length} after, too few to bound a bake's GPU time`]
  if (floor < SHARE_SETUP_MS) return [`three's bake took ${floor.toFixed(1)} ms of GPU time, under ${SHARE_SETUP_MS} ms: the setup did not hold`]
  if (starts.length < 3) return [`${starts.length} bakes, too few to judge the share`]
  const costMs = floor * SHARE_CALIBRATION_MARGIN
  const failures = shareOverruns(starts, costMs).map(({ first, last, spentMs, allowedMs }) =>
    `bakes ${first} to ${last - 1} spent at least ${spentMs.toFixed(1)} ms of GPU time in the ${(starts[last] - starts[first]).toFixed(1)} ms to bake ${last}, over the ${allowedMs.toFixed(1)} ms its share and one burst allow`)
  return failures.length > SHARE_FAILURES_SHOWN ? [...failures.slice(0, SHARE_FAILURES_SHOWN), `and ${failures.length - SHARE_FAILURES_SHOWN} more`] : failures
}

export function liveRest(record, log) {
  const failures = []
  const [start] = of(record, 'changes-start')
  const [stream] = of(record, 'stream-end')
  const [end] = of(record, 'changes-end')
  if (!start || !stream) return ['the changes never ran']
  if (!end) return ['the last change of the stream was not baked: nothing baked after the changes stopped']
  const during = of(record, 'bake').filter((event) => event.t >= start.t && event.t <= stream.t)
  const after = of(record, 'bake').filter((event) => event.t > end.t)
  const lastBake = after.at(-1) ?? during.at(-1)
  const settled = (lastBake?.t ?? end.t) + 250
  const restFrames = of(record, 'frame').filter((event) => event.t > settled)
  const streamFrames = of(record, 'frame').filter((event) => event.t >= start.t && event.t <= stream.t)
  log(`${during.length} bakes in 1 s of changes at 100/s, ${after.length} after, in ${streamFrames.length} frames; last bake saw change ${lastBake?.change}, final ${end.change}; ${restFrames.length} frames at rest`)
  if (during.length > 22) failures.push(`${during.length} bakes in one second at 20/s`)
  if (during.length < 15) failures.push(`${during.length} bakes in one second of changes at 20/s`)
  if (!lastBake || lastBake.change !== end.change) failures.push(`the last change (${end.change}) was not baked; the last bake saw ${lastBake?.change}`)
  if (after.length > 1) failures.push(`${after.length} bakes after the changes stopped`)
  if (restFrames.length > 0) failures.push(`${restFrames.length} frames at rest`)
  // A demand canvas draws the frame that bakes and no other: a bake that asked for a frame drew about two per bake.
  if (streamFrames.length > 1.5 * during.length + 2) failures.push(`${streamFrames.length} frames for ${during.length} bakes on a demand canvas`)
  return failures
}

export function liveThrow(record, log) {
  const errors = of(record, 'error')
  const bakes = of(record, 'bake')
  const firstError = errors[0]?.t ?? Infinity
  const restFrames = of(record, 'frame').filter((event) => event.t > firstError + 250)
  log(`${errors.length} errors, ${bakes.length} bakes, ${restFrames.length} frames after the error`)
  const failures = []
  if (errors.length !== 1) failures.push(`${errors.length} errors reported, expected 1`)
  if (bakes.length > 0) failures.push(`${bakes.length} bakes completed with a throwing beforeBake`)
  if (restFrames.length > 0) failures.push(`${restFrames.length} frames after the error`)
  return failures
}

// How many judged frames bake is the GPU budget's to decide (decisions.md
// #135): on m2's Metal a third of the GPU paid for bakes in 106 and 107 of
// 111 judged frames (2026-12-19). So this judges where each bake falls, and
// that no frame bakes twice.
export function frameOrder(record, log) {
  const frameEvents = of(record, 'frame')
  const frames = frameEvents.map((event) => event.frame)
  const recordedMs = frameEvents.length > 1 ? frameEvents[frameEvents.length - 1].t - frameEvents[0].t : 0
  const judged = frames.slice(FRAME_ORDER_UNJUDGED_FRAMES)
  const bakes = of(record, 'bake')
  const early = bakes.filter((event) => event.callbacksRan !== 2)
  const perFrame = judged.map((frame) => bakes.filter((event) => event.frame === frame).length)
  const doubled = judged.filter((_, index) => perFrame[index] > 1)
  const baked = bakedJudgedFrames(frames, bakes.map((event) => event.frame))
  log(`${bakes.length} bakes over ${frames.length} recorded frames in ${(recordedMs / 1000).toFixed(1)} s; ${early.length} before a frame callback ran; ${baked} of ${judged.length} judged frames baked, ${doubled.length} more than once`)
  const failures = []
  if (early.length > 0) failures.push(`${early.length} bakes ran before the frame's callbacks (first saw ${early[0].callbacksRan} of 2)`)
  if (doubled.length > 0) failures.push(`${doubled.length} of ${judged.length} frames baked more than once, first frame ${doubled[0]}`)
  if (baked < FRAME_ORDER_MIN_BAKES) failures.push(`${baked} of ${judged.length} judged frames baked, too few to judge where a bake falls`)
  if (of(record, 'onLoaded').length !== 1) failures.push('<Loading> did not complete')
  return failures
}
