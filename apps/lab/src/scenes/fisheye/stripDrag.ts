// Strip drag — a finger moves a strip of content under a glass that stays where it is.
//
// The law: the content under the finger stays under it. The glass bends the strip,
// so near the glass the strip moves fewer px than the finger, and `fisheyeSource`
// says which content the finger holds. Let go, the strip keeps its speed and slows
// down by itself.
//
// Ownership: this file decides which content px stands at the middle of the glass.
// The scene moves its page to match, draws the bend, and says what a tap means.

import { followPress, type FollowedPress } from '@petepetrash/munari/gpu'
import { FISHEYE_DEFAULTS, fisheyeSource, type FisheyeParams } from './fisheyeLaw'

/** The lens of a strip that the page shows itself, before the canvas draws it and in a browser without WebGPU. */
export const NO_LENS: FisheyeParams = { ...FISHEYE_DEFAULTS, amplitude: 1 }

/** The speed a strip keeps is measured over at least the finger's last 80 ms. A slow page delivers one move in that time. */
const SPEED_WINDOW_MS = 80
/** Content px per ms. Slower than this the strip has stopped: a 60 Hz frame would move it under a tenth of a px. */
const REST_SPEED = 0.005
/** How fast a glide closes on its target, and the px at which it has arrived. */
const GLIDE_MS = 90
const ARRIVED_PX = 0.25

/** The page draws on whole device px, so a strip moved by whole ones needs no correction there. */
export const onDevicePixel = (px: number) => Math.round(px * window.devicePixelRatio) / window.devicePixelRatio

interface Move {
  readonly at: number
  readonly focus: number
}

/** The moves of the last `SPEED_WINDOW_MS`, and the one before them, where they started from. */
function recentMoves(moves: readonly Move[], now: number): readonly Move[] {
  let start = 0
  moves.forEach((move, i) => {
    if (now - move.at >= SPEED_WINDOW_MS) start = i
  })
  return moves.slice(start)
}

export interface StripDragOptions {
  readonly axis: 'x' | 'y'
  /** The first and last content px that can stand at the middle of the glass. */
  readonly ends: readonly [number, number]
  /** How far a finger moves before the strip does. 0 where a press has nothing to tap. */
  readonly slopPx: number
  /** The time in which a released strip loses all but 1/e of its speed. */
  readonly coastMs: number
  lens(): FisheyeParams
  reducedMotion(): boolean
  /** The middle of the glass along the axis, in client px. */
  glassAt(): number
  /** Whether a press on this element is a press on the strip. */
  takes(target: Element): boolean
  onMove(focus: number): void
  /** A finger has started or stopped moving the strip. */
  onCarry?(carrying: boolean): void
  /** A finger came up without moving the strip, on this content px. */
  onTap?(content: number): void
}

export interface StripDrag {
  glideTo(focus: number): void
  /** Whether the last press moved the strip or stopped it, so that its click is not a tap. */
  lastPressMoved(): boolean
  end(): void
}

export function startStripDrag(startFocus: number, options: StripDragOptions): StripDrag {
  const { axis, slopPx, coastMs } = options
  const [first, last] = options.ends
  const within = (focus: number) => Math.min(last, Math.max(first, focus))
  let focus = within(startFocus)
  let frame = 0
  let coasting = false
  let press: FollowedPress | null = null
  let pressMoved = false

  const standAt = (next: number) => {
    focus = within(next)
    options.onMove(focus)
  }
  const stop = () => {
    cancelAnimationFrame(frame)
    frame = 0
    coasting = false
  }
  const animate = (step: (dtMs: number) => boolean) => {
    stop()
    let before = performance.now()
    const tick = (now: number) => {
      const moves = step(Math.max(0, now - before))
      before = now
      if (moves) frame = requestAnimationFrame(tick)
      else stop()
    }
    frame = requestAnimationFrame(tick)
  }
  const coast = (speed: number) => {
    if (options.reducedMotion() || Math.abs(speed) < REST_SPEED) return
    let left = speed
    animate((dtMs) => {
      const kept = Math.exp(-dtMs / coastMs)
      standAt(focus + left * coastMs * (1 - kept))
      left *= kept
      return Math.abs(left) >= REST_SPEED && focus > first && focus < last
    })
    coasting = true
  }
  const glideTo = (target: number) => {
    const to = within(target)
    stop()
    if (options.reducedMotion()) return standAt(to)
    animate((dtMs) => {
      const next = focus + (to - focus) * (1 - Math.exp(-dtMs / GLIDE_MS))
      const arrived = Math.abs(to - next) < ARRIVED_PX
      standAt(arrived ? to : next)
      return !arrived
    })
  }

  const down = (start: PointerEvent) => {
    const { target } = start
    const isMainPress = start.isTrusted && start.isPrimary && start.button === 0
    if (!isMainPress || press || !(target instanceof Element) || !options.takes(target)) return
    const glass = options.glassAt()
    // How far the content under the finger lies from the content at the middle of the glass.
    const reach = (event: PointerEvent) => {
      const lens = options.lens()
      return fisheyeSource((axis === 'x' ? event.clientX : event.clientY) - glass, 0, lens.amplitude, lens)
    }
    let held: number | null = null
    let moves: readonly Move[] = []
    const hold = (event: PointerEvent) => {
      held = focus + reach(event)
      moves = [{ at: event.timeStamp, focus }]
      options.onCarry?.(true)
    }
    pressMoved = coasting
    const holdsAtOnce = coasting || slopPx === 0
    stop()
    if (holdsAtOnce) hold(start)
    press = followPress(start, {
      move(event) {
        if (held === null) {
          const travel = Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY)
          if (travel >= slopPx) hold(event)
          return
        }
        pressMoved = true
        standAt(held - reach(event))
        moves = [...recentMoves(moves, event.timeStamp), { at: event.timeStamp, focus }]
      },
      end(release) {
        press = null
        if (held === null) {
          if (release) options.onTap?.(focus + reach(release))
          return
        }
        options.onCarry?.(false)
        if (!release) return
        const from = recentMoves(moves, release.timeStamp)[0]
        if (from && release.timeStamp > from.at) coast((focus - from.focus) / (release.timeStamp - from.at))
      },
    })
  }
  window.addEventListener('pointerdown', down, { capture: true })

  return {
    glideTo,
    lastPressMoved: () => pressMoved,
    end() {
      window.removeEventListener('pointerdown', down, { capture: true })
      press?.cancel()
      stop()
    },
  }
}
