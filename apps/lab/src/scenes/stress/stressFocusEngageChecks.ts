// Stress focus engage checks — Enter and Escape, focus under a camera tween, and the Dial proxy.
// Owns the checks that read the log and the document after engage keys, a
// moving camera, and the slider proxy's ARIA value; the ring and arrow checks
// live in stressFocusRingChecks.

import type { FocusSceneEvent } from '@petepetrash/munari'
import { CAMERA_EPSILON, DIAL_ID, DIAL_SETTLE_LIMIT_MS, SETTLE_LIMIT_MS, TWEEN_STEPS, type FocusLog, type Rig } from './stressFocusModel'
import { activeGroup, press, startAt, stepIn } from './stressFocusKeys'

// ── engage and escape ──────────────────────────────────────────────────

const engagedRoots = (): number => document.querySelectorAll('[data-engaged="1"]').length

function eventSince(log: FocusLog, from: number, cause: string): FocusSceneEvent | undefined {
  return log.events.slice(from).find((event) => event.cause === cause)
}

function descendFaults(log: FocusLog): string[] {
  const faults: string[] = []
  const from = log.events.length
  press('Enter')
  const descended = eventSince(log, from, 'descend')
  if (!descended || descended.groupId !== 'g1' || descended.level !== 'interior') faults.push(`Enter reported ${descended ? `${descended.level} ${descended.groupId}` : 'no descend'}`)
  if (!(document.activeElement instanceof HTMLButtonElement) || activeGroup() !== 'g1') faults.push('Enter did not focus the group control')
  if (engagedRoots() === 0) faults.push('no root carried data-engaged after Enter')
  return faults
}

function releaseFaults(log: FocusLog): string[] {
  const faults: string[] = []
  const from = log.events.length
  press('Escape')
  const released = eventSince(log, from, 'release')
  if (!released || released.groupId !== 'g1') faults.push(`Escape reported ${released?.cause ?? 'no release'}`)
  if (engagedRoots() !== 0) faults.push('data-engaged stayed after Escape')
  if (activeGroup() !== 'g1' || document.activeElement instanceof HTMLButtonElement) faults.push('release did not leave focus on the unit')
  return faults
}

function ascendFaults(log: FocusLog, canvas: HTMLCanvasElement | null): string[] {
  const from = log.events.length
  press('Escape')
  const ascended = eventSince(log, from, 'ascend')
  return ascended && document.activeElement === canvas ? [] : [`second Escape ${ascended ? 'did not reach the canvas' : 'reported no ascend'}`]
}

function sceneEscapeFaults(log: FocusLog, canvas: HTMLCanvasElement | null): string[] {
  const from = log.events.length
  press('Escape')
  const escaped = eventSince(log, from, 'escape')
  const unmoved = document.activeElement === canvas
  return escaped?.level === 'scene' && unmoved ? [] : [`scene Escape reported ${escaped?.cause ?? 'nothing'}, focus ${unmoved ? 'kept' : 'moved'}`]
}

export async function checkEngage(rig: Rig): Promise<void> {
  const { ctx, log, canvas } = rig
  const started = await startAt(rig, 'g1')
  const faults = [...descendFaults(log), ...releaseFaults(log), ...ascendFaults(log, canvas()), ...sceneEscapeFaults(log, canvas())]
  const held = started && faults.length === 0
  ctx.check('Enter engages a group, Escape releases it, ascends to the canvas and then reaches the scene', held, held
    ? 'Enter descended into g1 and set data-engaged; Escape released, ascended to the canvas, then reported escape at scene level with focus unmoved'
    : started ? faults.join('; ') : 'focus never reached g1')
}

// ── focus under a camera tween ─────────────────────────────────────────

interface TweenWalk {
  readonly faults: string[]
  readonly expected: string
  readonly sawMotion: boolean
}

async function walkDuringTween(rig: Rig, homeX: number): Promise<TweenWalk> {
  const { ctx, layout, log } = rig
  const faults: string[] = []
  let expected = layout.ring[0] ?? ''
  let sawMotion = false
  for (let step = 0; step < TWEEN_STEPS && !ctx.signal.aborted; step++) {
    const before = log.events.length
    press('Tab')
    expected = stepIn(layout.ring, expected, 1)
    if (log.events.length !== before + 1 || activeGroup() !== expected) faults.push(`step ${step + 1} focused ${activeGroup() ?? 'nothing'}, wanted ${expected}`)
    if (Math.abs((log.camera?.() ?? homeX) - homeX) > CAMERA_EPSILON) sawMotion = true
    await ctx.frames(1)
  }
  return { faults, expected, sawMotion }
}

export async function checkTweening(rig: Rig): Promise<void> {
  const { ctx, layout, log } = rig
  log.mode = 'tween'
  const homeX = log.camera?.() ?? 0
  const started = await startAt(rig, layout.ring[0] ?? '')
  const requestsBefore = log.requests.length
  const eventsBefore = log.events.length
  const { faults, expected, sawMotion } = await walkDuringTween(rig, homeX)
  const settled = await ctx.until(() => log.tweenTarget === null, SETTLE_LIMIT_MS)
  const newEvents = log.events.slice(eventsBefore)
  const strangers = log.requests.slice(requestsBefore).filter((request) => !newEvents.some((event) => event.groupId === request.groupId))
  const kept = activeGroup() === expected
  log.mode = 'record'
  const held = started && faults.length === 0 && settled && strangers.length === 0 && kept
  ctx.check('focus follows the ring while the camera tweens toward each reframe', held, held
    ? `${TWEEN_STEPS} Tab presses one frame apart, ${log.requests.length - requestsBefore} reframe requests (camera ${sawMotion ? 'moved' : 'did not move'}), focus on ${expected} when the tween settled`
    : [...faults.slice(0, 3), settled ? '' : 'the camera tween never settled', strangers.length ? `${strangers.length} requests named a group with no event` : '', kept ? '' : `focus ended on ${activeGroup() ?? 'nothing'}, wanted ${expected}`].filter(Boolean).join('; '))
}

// ── the dial's proxy ───────────────────────────────────────────────────

function dialProxy(): HTMLElement | null {
  const active = document.activeElement
  return active instanceof HTMLElement && active.getAttribute('role') === 'slider' ? active : null
}

export async function checkDial(rig: Rig): Promise<void> {
  const { ctx } = rig
  const started = await startAt(rig, DIAL_ID)
  const proxy = dialProxy()
  const min = proxy?.getAttribute('aria-valuemin')
  const max = proxy?.getAttribute('aria-valuemax')
  press('End')
  const high = await ctx.until(() => dialProxy()?.getAttribute('aria-valuenow') === max, DIAL_SETTLE_LIMIT_MS)
  const highText = dialProxy()?.getAttribute('aria-valuetext')
  press('Home')
  const low = await ctx.until(() => dialProxy()?.getAttribute('aria-valuenow') === min, DIAL_SETTLE_LIMIT_MS)
  const held = started && proxy !== null && min !== null && max !== null && Number(max) > Number(min) && high && low
  ctx.check('the Dial slider proxy reports its value and jumps to its ends', held, held
    ? `End moved aria-valuenow to ${max} ("${highText ?? ''}") and Home back to ${min}`
    : `proxy ${proxy ? 'found' : 'missing'}, min ${min}, max ${max}, End reached ${high}, Home reached ${low}`)
}
