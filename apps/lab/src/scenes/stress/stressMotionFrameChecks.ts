// Stress motion frame checks — carried motion, canvas frame steps and the /gpu work claim.
//
// Owns the checks that run after the rest clock checks: the carried-motion handoff, the frame step cap and the /gpu rest clock claim.

import type { RestClock } from '@petepetrash/munari'
import { getGpuHostStats } from '@petepetrash/munari/gpu'
import type { StressContext } from './stressHarness'
import { untilRest } from './stressMotionClockChecks'
import {
  CARRIED_LEAD_MS, DRAWN_FRAME_SHARE, FRAME_STEP_FRAMES, GPU_ID, IDLE_FIRST_STEP_S, LONGEST_STEP_S, QUIET_MARGIN_MS, QUIET_WINDOW_MS,
  RAMP_LIMIT_MS, SETTLE_LIMIT_MS, WAKE_WINDOW_MS,
} from './stressMotionConstants'
import { sortWokenFrames, watchGpuFrames, wokenGpuFrames } from './stressMotionGpuFrames'
import type { CarriedRig, SceneApi, StepLog } from './stressMotionLogs'

function stepSizes(values: readonly number[]): number[] {
  return values.slice(1).map((value, index) => value - (values[index] ?? 0))
}

export async function measureCarried(rig: CarriedRig): Promise<void> {
  const { ctx, clock, log } = rig
  const ready = await ctx.until(() => log.sample !== null, SETTLE_LIMIT_MS)
  log.reading = true
  rig.setRequested(true)
  const end = performance.now() + RAMP_LIMIT_MS
  let framesInScene = 0
  while (performance.now() < end && framesInScene < 12 && !ctx.signal.aborted) {
    clock.wake()
    await ctx.frames(1)
    if (rig.presentation() === 'scene') framesInScene += 1
  }
  log.reading = false
  const unequal = log.pairs.filter((pair) => pair.applied !== pair.sampled)
  const phases = new Set(log.values.map((entry) => entry.presentation))
  const steps = stepSizes(log.values.map((entry) => entry.value))
  const positive = steps.filter((step) => step > 0)
  const median = [...positive].sort((a, b) => a - b)[Math.floor(positive.length / 2)] ?? 0
  const backwards = steps.filter((step) => step < 0).length
  const leads = log.values.slice(1).map((entry, index) => {
    const previous = log.values[index] ?? entry
    return (entry.value - previous.value) - (entry.writtenMs - previous.frameMs)
  })
  const jumps = leads.filter((lead) => lead > CARRIED_LEAD_MS)
  const crossed = phases.has('scene') && phases.size > 1
  const held = ready && unequal.length === 0 && log.pairs.length > 0 && crossed && backwards === 0 && jumps.length === 0 && positive.length > 0
  ctx.check('carried motion crosses the handoff and the mesh reads the value the page wrote', held, held
    ? `${log.pairs.length} mesh reads equal the page write; ${log.values.length} writes across ${[...phases].join(', ')} advanced by ${median.toFixed(1)} ms per frame with no jump`
    : `${unequal.length} of ${log.pairs.length} reads differ from the write${unequal[0] ? ` (${unequal[0].applied} against ${unequal[0].sampled})` : ''}; phases ${[...phases].join(', ')}; ${backwards} backward steps, ${jumps.length} steps longer than the time they had, by up to ${Math.max(0, ...leads).toFixed(1)} ms; ready ${ready}`)
  const rested = await untilRest(ctx, clock)
  await ctx.sleep(QUIET_MARGIN_MS)
  const writesAtRest = log.applyCount
  await ctx.sleep(QUIET_WINDOW_MS)
  const stopped = rested && log.applyCount === writesAtRest
  ctx.check('carried motion stops at rest', stopped, stopped
    ? `no writes in ${QUIET_WINDOW_MS} ms after the clock rested`
    : `${log.applyCount - writesAtRest} writes in ${QUIET_WINDOW_MS} ms after rest${rested ? '' : '; the clock never rested'}`)
}

export async function measureFrameSteps(ctx: StressContext, api: SceneApi, log: StepLog): Promise<void> {
  await ctx.sleep(QUIET_MARGIN_MS + QUIET_WINDOW_MS)
  log.recording = true
  const start = performance.now()
  api.invalidate()
  await ctx.until(() => log.steps.length >= FRAME_STEP_FRAMES, RAMP_LIMIT_MS)
  const elapsedS = (performance.now() - start) / 1000
  log.recording = false
  const [first = 0, ...rest] = log.steps
  const total = log.steps.reduce((sum, step) => sum + step, 0)
  const faults: string[] = []
  if (log.steps.length < FRAME_STEP_FRAMES) faults.push(`only ${log.steps.length} frames`)
  if (!(first > 0 && first <= IDLE_FIRST_STEP_S + 1e-6)) faults.push(`first step after idle ${first}`)
  const long = rest.find((step) => step > LONGEST_STEP_S + 1e-9 || step < 0)
  if (long !== undefined) faults.push(`step ${long}`)
  if (total > elapsedS + 0.05 || total < elapsedS * 0.5) faults.push(`steps summed to ${total.toFixed(3)} s over ${elapsedS.toFixed(3)} s`)
  ctx.check('a canvas frame steps by the frame time, capped after idle', faults.length === 0, faults.length === 0
    ? `${log.steps.length} frames, first step ${(first * 1000).toFixed(1)} ms after idle, summing to ${total.toFixed(3)} s of ${elapsedS.toFixed(3)} s`
    : faults.join('; '))
}

export async function measureGpuClaim(ctx: StressContext, clock: RestClock): Promise<void> {
  const rested = await untilRest(ctx, clock)
  await ctx.sleep(QUIET_MARGIN_MS)
  const watch = watchGpuFrames()
  const idle = getGpuHostStats(GPU_ID)
  clock.wake()
  await ctx.frames(2)
  const active = getGpuHostStats(GPU_ID)
  const woken = await wokenGpuFrames(ctx, clock, watch, WAKE_WINDOW_MS)
  const restedAgain = await untilRest(ctx, clock)
  await ctx.sleep(QUIET_MARGIN_MS)
  const after = getGpuHostStats(GPU_ID)
  await ctx.sleep(QUIET_WINDOW_MS)
  const quiet = getGpuHostStats(GPU_ID)
  watch.stop()
  const { drawn, heldForGpu } = sortWokenFrames(woken, watch)
  const everyFrame = drawn > 0 && drawn >= (woken.length - heldForGpu) * DRAWN_FRAME_SHARE
  const held = rested && restedAgain && idle.workClaims === 0 && active.workClaims === 1 && after.workClaims === 0 && quiet.renderCount === after.renderCount && everyFrame
  ctx.check('the /gpu rest clock holds a work claim only while active', held, held
    ? `claims ${idle.workClaims} at rest, ${active.workClaims} woken, ${after.workClaims} after rest; ${drawn} of ${woken.length} woken frames drawn, ${heldForGpu} held for the GPU; no renders in ${QUIET_WINDOW_MS} ms after rest`
    : `claims ${idle.workClaims} at rest, ${active.workClaims} woken, ${after.workClaims} after rest; ${drawn} of ${woken.length} woken frames drawn, ${heldForGpu} held for the GPU; ${quiet.renderCount - after.renderCount} renders after rest; rested ${rested}/${restedAgain}`)
}
