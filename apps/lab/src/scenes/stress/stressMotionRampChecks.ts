// Stress motion ramp checks — the driver checks: hold mid-ramp, reverse mid-ramp, end exactly.
//
// Owns the checks that stop and reverse the cards' drivers and read where each crossing ends.

import { END_EPSILON, HELD_EPSILON, HOLD_FRAMES, RAMP_LIMIT_MS, REVERSALS, REVERSE_DOWN_AT, REVERSE_UP_AT, SETTLE_LIMIT_MS } from './stressMotionConstants'
import type { Destination, Rig } from './stressMotionLogs'

const wanted = (requested: boolean): Destination => (requested ? 'scene' : 'page')

function describeCards(rig: Rig, failing: (index: number) => boolean): string {
  return rig.logs.status
    .map((status, index) => ({ index, status }))
    .filter(({ index }) => failing(index))
    .slice(0, 4)
    .map(({ index, status }) => `card ${index}: ${status?.presentation ?? 'null'}${status?.isTransitioning ? ' moving' : ''}, progress ${rig.logs.progress[index]?.get().toFixed(3) ?? 'none'}`)
    .join('; ')
}

function lead(rig: Rig): number {
  return rig.logs.progress[0]?.get() ?? 0
}

export async function pauseMidRamp(rig: Rig): Promise<void> {
  const { ctx, logs, count } = rig
  rig.setRequests(Array.from({ length: count }, () => true))
  const midway = await ctx.until(() => lead(rig) >= REVERSE_UP_AT && lead(rig) < 1, RAMP_LIMIT_MS)
  logs.paused = true
  await ctx.frames(1)
  const before = logs.progress.map((reader) => reader?.get() ?? -1)
  await ctx.frames(HOLD_FRAMES)
  const after = logs.progress.map((reader) => reader?.get() ?? -1)
  const moved = after.flatMap((value, index) => (Math.abs(value - (before[index] ?? -1)) > HELD_EPSILON ? [`card ${index} moved ${before[index]?.toFixed(4)} to ${value.toFixed(4)}`] : []))
  logs.paused = false
  const resumed = await ctx.until(() => logs.status.every((status, index) => status?.presentation === 'scene' && !status.isTransitioning && Math.abs((logs.progress[index]?.get() ?? 0) - 1) < END_EPSILON), SETTLE_LIMIT_MS)
  const held = midway && moved.length === 0 && resumed
  ctx.check('a driver stopped mid-ramp holds its progress and the crossing finishes on resume', held, held
    ? `${count} ramps held ${HOLD_FRAMES} frames from progress ${Math.min(...before).toFixed(2)} to ${Math.max(...before).toFixed(2)}, then reached the scene`
    : [!midway ? `lead card never reached ${REVERSE_UP_AT}` : '', ...moved.slice(0, 3), resumed ? '' : describeCards(rig, (index) => logs.status[index]?.presentation !== 'scene')].filter(Boolean).join('; '))
}

async function reverseMidRamp(rig: Rig): Promise<{ readonly reversedAt: number[]; readonly finals: boolean[] }> {
  const { ctx, count } = rig
  const reversedAt: number[] = []
  rig.setRequests(Array.from({ length: count }, () => false))
  await ctx.until(() => lead(rig) <= REVERSE_DOWN_AT, RAMP_LIMIT_MS)
  for (let reversal = 0; reversal < REVERSALS && !ctx.signal.aborted; reversal++) {
    const toScene = reversal % 2 === 0
    reversedAt.push(lead(rig))
    rig.setRequests(Array.from({ length: count }, () => toScene))
    await ctx.until(() => (toScene ? lead(rig) >= REVERSE_UP_AT : lead(rig) <= REVERSE_DOWN_AT), RAMP_LIMIT_MS)
  }
  const finals = Array.from({ length: count }, (_, index) => index % 2 === 0)
  rig.setRequests(finals)
  return { reversedAt, finals }
}

function endFaults(rig: Rig, finals: readonly boolean[], pick: (index: number) => boolean): string[] {
  const { logs } = rig
  return finals.flatMap((toScene, index) => {
    if (!pick(index)) return []
    const status = logs.status[index]
    const progress = logs.progress[index]?.get()
    const want = toScene ? 1 : 0
    const settled = status?.presentation === wanted(toScene) && !status.isTransitioning
    const exact = progress !== undefined && Math.abs(progress - want) < END_EPSILON
    return settled && exact ? [] : [`card ${index} wanted ${wanted(toScene)} at ${want}: ${status?.presentation ?? 'null'}${status?.isTransitioning ? ' moving' : ''} at ${progress?.toFixed(6) ?? 'none'}`]
  })
}

export async function reverseAndSettle(rig: Rig): Promise<void> {
  const { ctx, logs, count } = rig
  const { reversedAt, finals } = await reverseMidRamp(rig)
  const settled = await ctx.until(() => endFaults(rig, finals, () => true).length === 0, SETTLE_LIMIT_MS)
  const wrongTarget = logs.drive.flatMap((log, index) => (log.lastTarget === wanted(finals[index] ?? false) ? [] : [`card ${index} last told ${log.lastTarget ?? 'nothing'}, wanted ${wanted(finals[index] ?? false)}`]))
  ctx.check('every driver is told the target of the latest request', wrongTarget.length === 0 && logs.drive.every((log) => log.steps > 0), wrongTarget.length === 0
    ? `${count} drivers, ${logs.drive.reduce((sum, log) => sum + log.steps, 0)} steps, each ending on the last request`
    : wrongTarget.slice(0, 4).join('; '))
  const midRamp = reversedAt.every((value) => value > 0.05 && value < 0.95)
  const driven = endFaults(rig, finals, (index) => index % 2 === 0)
  const rangeFaults = logs.seen.flatMap((seen, index) => (index % 2 === 0 && (seen.min < 0 || seen.max > 1) ? [`card ${index} progress left 0..1: ${seen.min} to ${seen.max}`] : []))
  const crossingHeld = settled && midRamp && driven.length === 0 && rangeFaults.length === 0
  ctx.check('a crossing reversed mid-ramp ends where the last request put it', crossingHeld, crossingHeld
    ? `${REVERSALS} reversals at progress ${reversedAt.map((value) => value.toFixed(2)).join(', ')}; ${Math.ceil(count / 2)} driven cards ended at 0 or 1`
    : [midRamp ? '' : `reversed at ${reversedAt.map((value) => value.toFixed(3)).join(', ')}, not mid-ramp`, ...driven.slice(0, 3), ...rangeFaults.slice(0, 2)].filter(Boolean).join('; '))
  const moved = endFaults(rig, finals, (index) => index % 2 === 1)
  const motionFaults = logs.motion.flatMap((reader, index) => {
    if (index % 2 === 0) return []
    const seen = logs.motionSeen[index]
    const want = finals[index] ? 1 : 0
    const value = reader?.get()
    if (value === undefined) return [`card ${index} has no motion reader`]
    if (Math.abs(value - want) > END_EPSILON) return [`card ${index} motion ended at ${value}, wanted ${want}`]
    return seen && (seen.min < 0 || seen.max > 1) ? [`card ${index} motion left 0..1: ${seen.min} to ${seen.max}`] : []
  })
  const sceneSteps = logs.drive.filter((log, index) => index % 2 === 1 && finals[index] === true && log.scenePresentedSteps === 0)
  const motionHeld = moved.length === 0 && motionFaults.length === 0 && sceneSteps.length === 0
  ctx.check('useSurfaceMotion follows the same ramp and ends at its target', motionHeld, motionHeld
    ? `${Math.floor(count / 2)} motion cards ended at their request; every one that ended in the scene saw scenePresented`
    : [...moved.slice(0, 2), ...motionFaults.slice(0, 2), sceneSteps.length > 0 ? `${sceneSteps.length} scene-bound cards never saw scenePresented` : ''].filter(Boolean).join('; '))
}
