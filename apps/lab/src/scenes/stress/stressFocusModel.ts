// Stress focus model — the constants, log and layout the focus section shares.
// Owns the fixture's geometry and limits, the record the scene writes and the
// checks read, and the ring order a pressure level lays out.

import type { FocusSceneEvent, ReframeRequest } from '@petepetrash/munari'
import type { StressContext } from './stressHarness'

export const CANVAS_ID = 'stress-focus'
export const GROUP_ATTRIBUTE = 'data-stress-focus-group'
// Cards per pressure step beyond the first four: 6 at pressure 1, 4 + 2 per step after.
export const BASE_CARDS = 4
export const CARDS_PER_PRESSURE = 2
export const COLUMNS = 4
// World spacing of the grid at a camera 10 units away: wide enough that no two cards' rects touch.
export const COLUMN_SPACING = 2.2
export const ROW_SPACING = 1.4
export const CARD_WORLD_WIDTH = 1.5
export const CARD_WORLD_HEIGHT = 0.84
export const CARD_PIXELS: readonly [number, number] = [150, 84]
export const CAMERA_DISTANCE = 10
export const CAMERA_FOV = 50
// Far enough right that a card there lies wholly outside the 14.5-unit-wide frame at distance 10 and fov 50 on a 1400 by 900 canvas.
export const FAR_X = 14
export const DIAL_Y = -4
export const DIAL_DETENTS = 8
export const DIAL_LABEL = 'Stress dial'
export const FAR_ID = 'far'
export const DIAL_ID = 'dial'
export const READY_LIMIT_MS = 10_000
export const SETTLE_LIMIT_MS = 5_000
export const DIAL_SETTLE_LIMIT_MS = 4_000
// Presses sent in one task before the script yields a frame; the point of the section is that none waits for the last to settle.
export const BURST = 5
export const LAPS = 2
// Ring steps taken while the camera tween is in flight, one frame apart: fewer frames than the tween needs to settle.
export const TWEEN_STEPS = 8
// The fulfiller's tween: exponential approach, settled when within this many world units of its target.
export const TWEEN_RATE = 6
export const TWEEN_SETTLED = 1e-3
export const CAMERA_EPSILON = 1e-6

export type RequestMode = 'record' | 'tween'

export interface FocusLog {
  readonly events: FocusSceneEvent[]
  readonly requests: ReframeRequest[]
  readonly nudges: { dir: string }[]
  readonly asked: string[]
  mode: RequestMode
  allowedDirections: ReadonlySet<string>
  focusUnit: ((groupId: string) => boolean) | null
  tweenTarget: number | null
  camera: (() => number) | null
  invalidate: (() => void) | null
}

export function createLog(): FocusLog {
  return {
    events: [], requests: [], nudges: [], asked: [], mode: 'record', allowedDirections: new Set(), focusUnit: null,
    tweenTarget: null, camera: null, invalidate: null,
  }
}

export interface Layout {
  readonly cardCount: number
  readonly ids: readonly string[]
  readonly ring: readonly string[]
}

export function layoutFor(pressure: number): Layout {
  const cardCount = BASE_CARDS + CARDS_PER_PRESSURE * pressure
  const ids = Array.from({ length: cardCount }, (_, index) => `g${index}`)
  return { cardCount, ids, ring: [...ids, FAR_ID, DIAL_ID] }
}

export const gridPosition = (index: number): readonly [number, number] => {
  const column = index % COLUMNS
  const row = Math.floor(index / COLUMNS)
  return [(column - (COLUMNS - 1) / 2) * COLUMN_SPACING, -row * ROW_SPACING + ROW_SPACING]
}

export interface Rig {
  readonly ctx: StressContext
  readonly layout: Layout
  readonly log: FocusLog
  readonly canvas: () => HTMLCanvasElement | null
}
