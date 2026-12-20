// Stress motion clock checks — the rest clock, the mid-fade wake and the canvas draws.
//
// Owns the checks that wake and rest the root clock, and the helpers that wake it or wait for rest.

import type { RestClock } from '@petepetrash/munari'
import type { StressContext } from './stressHarness'
import {
  ACTIVE_FOR_MS, DRAWN_FRAME_SHARE, FADE_IN_MS, FADE_OUT_MS, FRAME_SLACK_MS, QUIET_MARGIN_MS, QUIET_WINDOW_MS, REST_AFTER_MS, WAKE_WINDOW_MS,
} from './stressMotionConstants'
import type { SceneApi } from './stressMotionLogs'
import { countRenders } from './stressScenePixels'

/** Wakes the clock on every frame for `ms`, returning the sampled activity. */
export async function wakeFor(ctx: StressContext, clock: RestClock, ms: number): Promise<{ active: boolean; rate: number; at: number }[]> {
  const samples: { active: boolean; rate: number; at: number }[] = []
  const end = performance.now() + ms
  while (performance.now() < end && !ctx.signal.aborted) {
    clock.wake()
    const at = performance.now()
    samples.push({ active: clock.active(), rate: clock.rate(at), at })
    await ctx.frames(1)
  }
  return samples
}

export async function untilRest(ctx: StressContext, clock: RestClock): Promise<boolean> {
  return ctx.until(() => !clock.active(), ACTIVE_FOR_MS + 1_000)
}

export async function measureRestClock(ctx: StressContext, clock: RestClock): Promise<void> {
  const events: boolean[] = []
  const stop = clock.subscribe(() => { events.push(clock.active()) })
  const rested = await untilRest(ctx, clock)
  const woken = await wakeFor(ctx, clock, WAKE_WINDOW_MS)
  const lastWakeStart = performance.now()
  clock.wake()
  const lastWakeEnd = performance.now()
  const timeline: { active: boolean; rate: number; at: number }[] = []
  while (clock.active() && performance.now() < lastWakeEnd + ACTIVE_FOR_MS + 1_000 && !ctx.signal.aborted) {
    await ctx.frames(1)
    const at = performance.now()
    timeline.push({ active: clock.active(), rate: clock.rate(at), at })
  }
  const restedAt = performance.now()
  const timeAtRest = clock.time(restedAt)
  await ctx.frames(3)
  const timeLater = clock.time(performance.now())
  const faults: string[] = []
  if (!rested) faults.push('the clock never rested before the first wake')
  if (woken.some((sample) => !sample.active)) faults.push('the clock reported rest while it was being woken')
  const firstWokenAt = woken[0]?.at ?? Infinity
  const steady = woken.filter((sample) => sample.at > firstWokenAt + FADE_IN_MS + FRAME_SLACK_MS)
  if (steady.some((sample) => Math.abs(sample.rate - 1) > 1e-6)) faults.push(`the rate was ${steady.find((sample) => Math.abs(sample.rate - 1) > 1e-6)?.rate} while woken past fadeIn`)
  const early = timeline.find((sample) => !sample.active && sample.at < lastWakeStart + ACTIVE_FOR_MS - FRAME_SLACK_MS)
  if (early) faults.push(`rest began ${(lastWakeStart + ACTIVE_FOR_MS - early.at).toFixed(0)} ms before restAfter plus fadeOut`)
  if (restedAt > lastWakeEnd + ACTIVE_FOR_MS + FRAME_SLACK_MS) faults.push(`rest began ${(restedAt - lastWakeEnd - ACTIVE_FOR_MS).toFixed(0)} ms late`)
  const afterRest = timeline.find((sample) => sample.at >= lastWakeEnd + ACTIVE_FOR_MS && sample.rate !== 0)
  if (afterRest) faults.push(`rate ${afterRest.rate} after rest`)
  if (timeLater !== timeAtRest) faults.push(`ambient time kept running at rest: ${timeAtRest} then ${timeLater}`)
  const notified = events.filter((active) => !active).length
  if (notified !== 1) faults.push(`${notified} rest notifications, wanted 1`)
  stop()
  ctx.check('the rest clock stays active while it is woken and rests after restAfter plus fadeOut', faults.length === 0, faults.length === 0
    ? `${woken.length} woken samples active at rate 1; rest began ${(restedAt - lastWakeEnd).toFixed(0)} ms after the last wake (restAfter ${REST_AFTER_MS} plus fadeOut ${FADE_OUT_MS}); time held at rest`
    : faults.join('; '))
}

export async function measureMidFadeWake(ctx: StressContext, clock: RestClock): Promise<void> {
  const stop = clock.subscribe(() => {})
  await wakeFor(ctx, clock, FRAME_SLACK_MS)
  const fading = await ctx.until(() => {
    const rate = clock.rate()
    return rate > 0.2 && rate < 0.8
  }, ACTIVE_FOR_MS + 1_000)
  const at = performance.now()
  const rateBefore = clock.rate(at)
  const timeBefore = clock.time(at)
  clock.wake()
  const rateAfter = clock.rate(at)
  const timeAfter = clock.time(at)
  const stillActive = clock.active()
  await ctx.sleep(FADE_IN_MS + FRAME_SLACK_MS)
  const risen = clock.rate()
  stop()
  const held = fading && Math.abs(rateAfter - rateBefore) < 0.05 && Math.abs(timeAfter - timeBefore) < 0.005 && stillActive && risen > rateBefore
  ctx.check('a wake during the fade continues the rate and time', held, held
    ? `rate ${rateBefore.toFixed(2)} to ${rateAfter.toFixed(2)} at the wake, then ${risen.toFixed(2)} after fadeIn; time moved ${(timeAfter - timeBefore).toFixed(4)} s`
    : `fading ${fading}, rate ${rateBefore.toFixed(3)} to ${rateAfter.toFixed(3)}, time ${timeBefore.toFixed(4)} to ${timeAfter.toFixed(4)}, active ${stillActive}, risen ${risen.toFixed(3)}`)
}

async function drawnWhileWoken(ctx: StressContext, clock: RestClock, api: SceneApi): Promise<{ renders: number; frames: number }> {
  const counter = countRenders(api.renderer)
  let frames = 0
  const end = performance.now() + WAKE_WINDOW_MS
  while (performance.now() < end && !ctx.signal.aborted) {
    clock.wake()
    await ctx.frames(1)
    frames += 1
  }
  counter.stop()
  return { renders: counter.count(), frames }
}

async function rendersWhileQuiet(ctx: StressContext, api: SceneApi): Promise<{ renders: number; frames: number }> {
  const counter = countRenders(api.renderer)
  const start = performance.now()
  let frames = 0
  while (performance.now() < start + QUIET_WINDOW_MS && !ctx.signal.aborted) {
    await ctx.frames(1)
    frames += 1
  }
  counter.stop()
  return { renders: counter.count(), frames }
}

export async function measureCanvasDraws(ctx: StressContext, clock: RestClock, api: SceneApi): Promise<void> {
  await untilRest(ctx, clock)
  await ctx.sleep(QUIET_MARGIN_MS)
  const woken = await drawnWhileWoken(ctx, clock, api)
  const rested = await untilRest(ctx, clock)
  await ctx.sleep(QUIET_MARGIN_MS)
  const quiet = await rendersWhileQuiet(ctx, api)
  const everyFrame = woken.frames > 0 && woken.renders >= woken.frames * DRAWN_FRAME_SHARE
  const held = everyFrame && rested && quiet.renders === 0 && quiet.frames > 0
  ctx.check('the canvas draws every frame while the clock is active and none once it rests', held, held
    ? `${woken.renders} renders in ${woken.frames} frames while woken; ${quiet.renders} in ${quiet.frames} frames after rest`
    : `${woken.renders} renders in ${woken.frames} frames while woken; ${quiet.renders} renders in ${quiet.frames} frames after rest${rested ? '' : '; the clock never rested'}`)
}
