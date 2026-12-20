// Stress focus ring checks — Tab walks, arrow moves, the navigation policy and reframe requests.
// Owns the checks that read the log after keys move focus across the ring and
// the grid; the engage, tween and Dial checks live in stressFocusEngageChecks.

import { BURST, COLUMNS, FAR_ID, LAPS, DIAL_ID, type Layout, type Rig } from './stressFocusModel'
import { activeGroup, press, startAt, stepIn } from './stressFocusKeys'

interface WalkResult {
  readonly faults: string[]
  readonly presses: number
  readonly visited: Set<string>
}

// A leaf-only group's proxy is its own unit (docs/focus.md), so Tab from it is a ring step; Tab from a card's last control exits it. The first press leaves a unit focused with focusUnit.
function causeLeaving(departing: string, pressNumber: number): 'ring' | 'exit' {
  return pressNumber === 1 || departing === DIAL_ID ? 'ring' : 'exit'
}

async function walkRing(rig: Rig, sign: 1 | -1): Promise<WalkResult> {
  const { ctx, layout, log } = rig
  const { ring } = layout
  const faults: string[] = []
  const visited = new Set<string>()
  const total = ring.length * LAPS + 1
  let expected = ring[0] ?? ''
  const startEvents = log.events.length
  let sent = 0
  while (sent < total && !ctx.signal.aborted) {
    const burst = Math.min(BURST, total - sent)
    for (let step = 0; step < burst; step++) {
      const before = log.events.length
      press('Tab', { shift: sign === -1 })
      sent += 1
      const departing = expected
      expected = stepIn(ring, expected, sign)
      const event = log.events[before]
      const group = activeGroup()
      visited.add(expected)
      if (log.events.length !== before + 1) faults.push(`press ${sent} made ${log.events.length - before} events`)
      else if (event?.groupId !== expected) faults.push(`press ${sent} reported ${event?.groupId ?? 'no group'}, wanted ${expected}`)
      else if (group !== expected) faults.push(`press ${sent} focused ${group ?? 'nothing'}, event said ${expected}`)
      else if (event.level === 'scene' || event.level === 'page') faults.push(`press ${sent} reported level ${event.level}`)
      else if (event.cause !== causeLeaving(departing, sent)) faults.push(`press ${sent} cause ${event.cause}, wanted ${causeLeaving(departing, sent)}`)
    }
    await ctx.frames(1)
  }
  return { faults: faults.slice(0, 4), presses: sent + (log.events.length - startEvents - sent), visited }
}

export async function checkTabForward(rig: Rig): Promise<void> {
  const { ctx, layout } = rig
  const started = await startAt(rig, layout.ring[0] ?? '')
  const result = started ? await walkRing(rig, 1) : null
  const everyGroup = result !== null && layout.ring.every((id) => result.visited.has(id))
  const held = started && result !== null && result.faults.length === 0 && everyGroup
  ctx.check('Tab walks the authored ring forward, wrapping, and every event names the focused element', held, held
    ? `${layout.ring.length * LAPS + 1} Tab presses in bursts of ${BURST} over ${layout.ring.length} groups, each with one event naming the focused group`
    : !started ? 'focus never reached the first group' : [...(result?.faults ?? []), everyGroup ? '' : 'a group was never reached'].filter(Boolean).join('; '))
}

export async function checkTabBackward(rig: Rig): Promise<void> {
  const { ctx, layout } = rig
  const started = await startAt(rig, layout.ring[0] ?? '')
  const result = started ? await walkRing(rig, -1) : null
  const held = started && result !== null && result.faults.length === 0
  ctx.check('Shift+Tab walks the ring backward, wrapping', held, held
    ? `${layout.ring.length * LAPS + 1} Shift+Tab presses over ${layout.ring.length} groups`
    : !started ? 'focus never reached the first group' : (result?.faults ?? []).join('; '))
}

// ── arrows and the navigation policy ───────────────────────────────────

interface ArrowStep {
  readonly key: string
  readonly to: string
}

function arrowScript(layout: Layout): ArrowStep[] {
  const down = layout.ids[COLUMNS + 1] ?? ''
  return [
    { key: 'ArrowRight', to: 'g1' }, { key: 'ArrowRight', to: 'g2' }, { key: 'ArrowLeft', to: 'g1' }, { key: 'ArrowLeft', to: 'g0' },
    { key: 'ArrowRight', to: 'g1' }, { key: 'ArrowDown', to: down }, { key: 'ArrowUp', to: 'g1' }, { key: 'ArrowLeft', to: 'g0' },
  ]
}

export async function checkArrows(rig: Rig): Promise<void> {
  const { ctx, layout, log } = rig
  const started = await startAt(rig, 'g0')
  const faults: string[] = []
  for (const step of arrowScript(layout)) {
    const before = log.events.length
    press(step.key)
    const event = log.events[before]
    if (event?.cause !== 'directional' || event.groupId !== step.to || activeGroup() !== step.to) {
      faults.push(`${step.key} reached ${activeGroup() ?? 'nothing'} (${event?.cause ?? 'no event'} ${event?.groupId ?? ''}), wanted ${step.to}`)
      break
    }
    if (ctx.signal.aborted) break
  }
  const held = started && faults.length === 0
  ctx.check('arrows move to the neighbour in their direction and the opposite arrow retraces', held, held
    ? `${arrowScript(layout).length} arrows across a ${COLUMNS}-column grid, each reaching its neighbour with cause directional`
    : started ? faults.join('; ') : 'focus never reached g0')
}

export async function checkNavPolicy(rig: Rig): Promise<void> {
  const { ctx, log } = rig
  const started = await startAt(rig, 'g0')
  log.nudges.length = 0
  log.asked.length = 0
  const eventsBefore = log.events.length
  log.allowedDirections = new Set(['up'])
  press('ArrowUp')
  const nudgedUp = log.nudges.length === 1 && log.nudges[0]?.dir === 'up'
  log.allowedDirections = new Set()
  press('ArrowUp')
  const refused = log.nudges.length === 1
  const asked = log.asked.length >= 2
  const stayed = activeGroup() === 'g0' && log.events.length === eventsBefore
  const held = started && nudgedUp && refused && asked && stayed
  ctx.check('a no-candidate arrow nudges only when the policy can move and never moves focus', held, held
    ? 'ArrowUp above the top row nudged once when the policy allowed up, did nothing when it did not, and focus stayed on g0 with no event'
    : `nudges ${JSON.stringify(log.nudges)}, asked ${JSON.stringify(log.asked)}, active ${activeGroup()}, new events ${log.events.length - eventsBefore}`)
}

// ── reframe requests ───────────────────────────────────────────────────

interface Rect { x: number; y: number; w: number; h: number }

function visibleShare(rect: Rect, viewport: { w: number; h: number }): number {
  const overlapX = Math.min(rect.x + rect.w, viewport.w) - Math.max(rect.x, 0)
  const overlapY = Math.min(rect.y + rect.h, viewport.h) - Math.max(rect.y, 0)
  return overlapX > 0 && overlapY > 0 ? (overlapX * overlapY) / (rect.w * rect.h) : 0
}

function coversCenter(rect: Rect, viewport: { w: number; h: number }): boolean {
  const cx = viewport.w / 2
  const cy = viewport.h / 2
  return rect.x <= cx && rect.x + rect.w >= cx && rect.y <= cy && rect.y + rect.h >= cy
}

export function checkReframes(rig: Rig): void {
  const { ctx, layout, log } = rig
  const requested = new Set(log.requests.map((request) => request.groupId))
  const unwarranted = log.requests.filter((request) => request.rect !== null && (visibleShare(request.rect, request.viewport) >= 0.5 || coversCenter(request.rect, request.viewport)))
  const onScreenAsked = layout.ids.filter((id) => requested.has(id))
  const farFocuses = log.events.filter((event) => event.groupId === FAR_ID && (event.level === 'unit' || event.level === 'interior') && event.cause !== 'pointer').length
  const farRequests = log.requests.filter((request) => request.groupId === FAR_ID).length
  const held = log.requests.length > 0 && unwarranted.length === 0 && onScreenAsked.length === 0 && farRequests === farFocuses && farFocuses > 0
  ctx.check('a reframe is requested exactly for the focused objects that are less than half visible', held, held
    ? `${farRequests} requests for the off-screen card across ${farFocuses} focuses, none for ${layout.cardCount} on-screen cards or the dial, none that were at least half visible`
    : `${log.requests.length} requests; on-screen groups asked ${onScreenAsked.join(',') || 'none'}; ${unwarranted.length} requests for a rect at least half visible or over the center; off-screen card focused ${farFocuses} times, requested ${farRequests}`)
}
