// Lamp position — where the bulb starts, how it drifts at rest, and how far
// it may be dragged.
//
// The law: idle motion stays inside the gap above the headline (decision
// #50), and the bulb stays a margin inside the viewport. The drift is a
// function of the lamp's animation-frame timestamp, so it stands still when
// frame time does.
//
// Fault: timed by performance.now, the light moved between the last page
// frame and the postcard's first lifted frame while the handoff gate held
// frame timestamps, and the card's lit paper differed by 150–1,028 px at
// Δ1–2 in 6 of 6 native handoffs; timed by the frame, 0 px in 8 of 8
// (2026-12-08).
//
// The drift's time is the lamp rest clock read at that frame timestamp, so
// the bulb holds still once the page has rested (decisions.md #88).
//
// Ownership: LightLamp moves the bulb and reports each frame; this module
// computes positions and keeps the drift's clock.

import { BULB_RADIUS } from './lightBulb'
import { lightLampRestClock } from './lightLampRest'

// Small idle motion stays inside the gap above the headline (decision #50).
const DRIFT_RADIUS_X = 12
const DRIFT_RADIUS_Y = 3
const DRIFT_PERIOD_MS = 24000
// The bulb can be dragged this close to the viewport's edge.
const LIGHT_MARGIN = BULB_RADIUS + 8

export interface Point {
  x: number
  y: number
}

function ellipseOffset(elapsedMs: number): Point {
  const angle = (elapsedMs / DRIFT_PERIOD_MS) * Math.PI * 2
  return { x: Math.sin(angle) * DRIFT_RADIUS_X, y: (1 - Math.cos(angle)) * DRIFT_RADIUS_Y }
}

/** Reads the lamp rest clock at the lamp's last frame timestamp; before the first frame, and when its loop restarts, at performance.now. */
export function createLampDrift() {
  let epoch = lightLampRestClock.time()
  let frameTime: number | null = null
  const now = () => frameTime ?? performance.now()
  return {
    frame: (time?: number) => { frameTime = time ?? null },
    now,
    restart: () => { epoch = lightLampRestClock.time(now()) },
    offset: () => ellipseOffset(Math.max(0, lightLampRestClock.time(now()) - epoch) * 1000),
  }
}

export type LampDrift = ReturnType<typeof createLampDrift>

export function clampToViewport(point: Point, page: HTMLElement | null): Point {
  return {
    x: Math.min(Math.max(point.x, LIGHT_MARGIN), Math.max(LIGHT_MARGIN, (page?.clientWidth ?? 0) - LIGHT_MARGIN)),
    y: Math.min(Math.max(point.y, LIGHT_MARGIN), Math.max(LIGHT_MARGIN, (page?.clientHeight ?? 0) - LIGHT_MARGIN)),
  }
}

// Above the postcard when the page has one, otherwise above the headline's
// right side, so the first shadows fall across the content.
export function initialLightPosition(line: HTMLElement | null, masthead: HTMLElement | null, page: HTMLElement | null): Point {
  if (!page || !masthead) return { x: LIGHT_MARGIN, y: LIGHT_MARGIN }
  const viewport = page.getBoundingClientRect()
  const box = masthead.getBoundingClientRect()
  const heading = line?.getBoundingClientRect()
  const card = masthead.querySelector('.postcard-hero-viewport')?.getBoundingClientRect()
  const desktop = viewport.width > 760
  const x = card ? card.left + card.width / 2 : heading ? heading.left + heading.width * 0.75 : box.right - LIGHT_MARGIN
  const top = card?.top ?? heading?.top ?? box.top
  return clampToViewport({ x: x - viewport.left, y: desktop ? top - viewport.top - 54 : 68 }, page)
}
