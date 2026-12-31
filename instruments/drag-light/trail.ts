// Drag trail — how many screen refreshes pass between an input and the first
// recorded image that shows it.
//
// The law: a page frame that no image shows is never counted as on time or as
// late. Its step gets two trails: the shortest one the missing frames allow and
// the longest. Every figure is computed for both.
//
// Ownership: run.mjs records and reads the pixels. This module does the
// arithmetic, and trail.test.ts feeds it recordings with known trails.

import { meanInterval } from '../meanInterval.mjs'

/** CSS px a shown place may fall short of the input's place and still count as there. */
const REACHED_WITHIN = 1
/** CSS px between two counted steps. */
const STEP = 2
const LIMIT_REFRESHES = 2
/** How often run.mjs sends a pointer move. */
const SENT_EVERY_MS = 8
/** CSS px the pointer travels past the thumb's range at each end. */
const OVERSHOOT = 14

/** A pointer event the page handled: when Chrome made it, the page frame showing then, and where it put the slider. */
export interface Input {
  readonly time: number
  readonly frame: number
  readonly place: number
}

export interface Step extends Input {
  readonly direction: number
}

export interface ShownPlace {
  readonly frame: number
  readonly place: number
}

export interface Trail {
  readonly low: number
  readonly high: number
  readonly lowMs: number
  readonly highMs: number
  /** Page frames from the one that handled the input to the image that shows it. */
  readonly frames: number
}

/** The inputs that moved at least STEP since the last one counted, each with its direction. */
export function stepsOf(inputs: readonly Input[]): Step[] {
  const steps: Step[] = []
  const [first] = inputs
  if (!first) return steps
  let last = first.place
  for (const input of inputs) {
    const moved = input.place - last
    if (Math.abs(moved) < STEP) continue
    steps.push({ ...input, direction: Math.sign(moved) })
    last = input.place
  }
  return steps
}

/**
 * The inputs with the moves between them put back. The browser merges the moves
 * that wait for a frame into one event, and a stall can swallow many. Each is
 * placed where a hand that never stopped would have been, so counting them all
 * gives the worst case. `times` maps a page frame to its start.
 */
export function withMergedMoves(inputs: readonly Input[], times: ReadonlyMap<number, number>): Input[] {
  const places = inputs.map((input) => input.place)
  const [low, high] = [Math.min(...places) - OVERSHOOT, Math.max(...places) + OVERSHOOT]
  const phaseOf = (place: number) => Math.acos(1 - (2 * (place - low)) / (high - low))
  const frames = [...times].sort((a, b) => a[0] - b[0])
  return inputs.flatMap((input, i) => {
    const before = inputs[i - 1]
    if (!before || Math.abs(input.place - before.place) < STEP) return [input]
    const gap = input.time - before.time
    const merged = Math.round(gap / SENT_EVERY_MS) - 1
    const moves = Array.from({ length: Math.max(0, merged) }, (_, move) => {
      const share = (move + 1) / (merged + 1)
      const time = before.time + share * gap
      const phase = phaseOf(before.place) + share * (phaseOf(input.place) - phaseOf(before.place))
      const frame = frames.filter(([, start]) => start <= time).at(-1)?.[0] ?? before.frame
      return { time, frame, place: low + ((1 - Math.cos(phase)) / 2) * (high - low) }
    })
    return [...moves, input]
  })
}

/** `time` and `at` are ms on one clock. A tenth of a refresh allows for frame times that are not exact. */
const refreshesBetween = (at: number, time: number, period: number) => Math.max(1, Math.ceil((time - at) / period - 0.1))

/**
 * The step's trail in refreshes: `high` ends at the first image that shows it,
 * `low` at the first frame that could have. `images` are { frame, place } in
 * frame order, and `times` maps a page frame to its start.
 */
export function trailOf(step: Step, images: readonly ShownPlace[], times: ReadonlyMap<number, number>, period: number): Trail {
  const isThere = (image: ShownPlace) => step.direction * (image.place - step.place) >= -REACHED_WITHIN
  const at = images.findIndex((image) => image.frame > step.frame && isThere(image))
  const reached = images[at]
  if (!reached) return { low: Infinity, high: Infinity, lowMs: Infinity, highMs: Infinity, frames: Infinity }
  const shown = reached.frame
  const before = images[at - 1]?.frame ?? step.frame
  const earliest = Math.min(shown, Math.max(before, step.frame) + 1)
  const startOf = (frame: number) => {
    const time = times.get(frame)
    if (time === undefined) throw new Error(`Page frame ${frame} has no time`)
    return time
  }
  const [low, high] = [startOf(earliest), startOf(shown)]
  return {
    low: refreshesBetween(step.time, low, period),
    high: refreshesBetween(step.time, high, period),
    lowMs: low - step.time,
    highMs: high - step.time,
    frames: shown - step.frame,
  }
}

export function quantile(values: readonly number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  const value = sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)]
  if (value === undefined) throw new Error('No values to take a quantile of')
  return value
}

/** A repeatable random source, so the same recording always gives the same interval. */
function randomFrom(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const DRAWS = 4000

/** The 95 % interval of `statistic` over drags drawn with replacement. `drags` holds one array per drag. */
function dragInterval(drags: readonly (readonly number[])[], statistic: (values: number[]) => number) {
  const random = randomFrom(20261230)
  const results = Array.from({ length: DRAWS }, () =>
    statistic(drags.flatMap(() => drags[Math.floor(random() * drags.length)] ?? [])))
  return { low: quantile(results, 0.025), high: quantile(results, 0.975) }
}

const shareWithin = (trails: readonly number[]) => trails.filter((trail) => trail <= LIMIT_REFRESHES).length / trails.length

/**
 * The verdict on one arm's thumb or light. `loads` holds one array per page
 * load, with one array of trails per drag. Late steps come in bursts that one
 * load can share, so the interval is the wider of the one over drags and the one
 * over the loads' own shares.
 */
export function judgeTrail(loads: readonly (readonly (readonly Trail[])[])[]) {
  const all = loads.flat(2)
  const bound = (key: 'low' | 'high') => {
    const values = loads.map((drags) => drags.map((drag) => drag.map((trail) => trail[key])))
    const shares = values.map((drags) => shareWithin(drags.flat()))
    const overDrags = dragInterval(values.flat(), shareWithin)
    const overLoads = shares.length > 1 ? meanInterval(shares) : overDrags
    const steps = values.flat(2)
    return {
      share: shareWithin(steps),
      shares,
      low: Math.max(0, Math.min(overDrags.low, overLoads.low)),
      high: Math.min(1, Math.max(overDrags.high, overLoads.high)),
      p95: quantile(steps, 0.95),
      median: quantile(steps, 0.5),
    }
  }
  const longest = bound('high')
  const shortest = bound('low')
  const verdict = longest.low >= 0.95 ? 'pass' : shortest.high < 0.95 ? 'fail' : 'undecided'
  return {
    steps: all.length,
    unverified: all.filter((trail) => trail.low !== trail.high).length,
    longest,
    shortest,
    medianMs: quantile(all.map((trail) => trail.highMs), 0.5),
    p95Ms: quantile(all.map((trail) => trail.highMs), 0.95),
    verdict,
  }
}
