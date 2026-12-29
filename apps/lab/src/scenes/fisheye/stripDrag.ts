// Strip drag — a finger moves a strip of content under a glass that stays where it is.
//
// The law: the content under the finger stays under it. The glass bends the strip,
// so near the glass the strip moves fewer px than the finger, and `fisheyeSource`
// says which content the finger holds. Let go, the strip keeps its speed and slows
// down by itself. Past an end a strip can stretch as an iOS list does: it follows
// the finger by less and less, and a spring brings it back.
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
// Both as measured on UIScrollView in Ilya Lobanov's "How UIScrollView works".
/** How much of a finger's first px past an end the strip follows. */
const STRETCH_SHARE = 0.55
/** How fast the spring brings a stretched strip back, in radians per ms. It is damped just enough not to swing. */
const SPRING_PER_MS = 0.01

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
  /** The length of the window the strip shows in, which its stretch past an end never reaches. Without it the strip stops at its ends. */
  windowPx?(): number
  lens(): FisheyeParams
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
  /** Where the strip stands when the finger has pulled it to `pulled`. */
  const stretched = (pulled: number) => {
    const end = within(pulled)
    const length = options.windowPx?.() ?? 0
    if (pulled === end || length <= 0) return end
    const past = Math.abs(pulled - end)
    return end + Math.sign(pulled - end) * length * (1 - 1 / ((past * STRETCH_SHARE) / length + 1))
  }
  /** How far a finger must have pulled the strip for it to stand at `shown`. */
  const pulledTo = (shown: number) => {
    const end = within(shown)
    const length = options.windowPx?.() ?? 0
    if (shown === end || length <= 0) return end
    const past = Math.min(Math.abs(shown - end), 0.95 * length)
    return end + (Math.sign(shown - end) * length * past) / (STRETCH_SHARE * (length - past))
  }
  let focus = within(startFocus)
  let frame = 0
  let coasting = false
  let press: FollowedPress | null = null
  let pressMoved = false

  const standAt = (next: number) => {
    focus = next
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
  /** Runs on at `speed`, and springs back from past an end. */
  const coast = (speed: number) => {
    const isPastEnd = focus !== within(focus)
    if (!isPastEnd && Math.abs(speed) < REST_SPEED) return
    let left = speed
    let springsTo = isPastEnd ? within(focus) : null
    const slowDown = (dtMs: number) => {
      const kept = Math.exp(-dtMs / coastMs)
      const next = focus + left * coastMs * (1 - kept)
      left *= kept
      const end = within(next)
      standAt(end)
      if (next === end) return Math.abs(left) >= REST_SPEED
      if (!options.windowPx) return false
      springsTo = end
      return true
    }
    // One exact step of a critically damped spring.
    const springBack = (end: number, dtMs: number) => {
      const past = focus - end
      const pull = left + SPRING_PER_MS * past
      const kept = Math.exp(-SPRING_PER_MS * dtMs)
      const next = (past + pull * dtMs) * kept
      left = (left - SPRING_PER_MS * pull * dtMs) * kept
      const isThrownBackIn = past * next < 0
      if (isThrownBackIn) springsTo = null
      const isBack = Math.abs(next) < ARRIVED_PX && Math.abs(left) < REST_SPEED
      standAt(isBack ? end : end + next)
      return !isBack
    }
    animate((dtMs) => (springsTo === null ? slowDown(dtMs) : springBack(springsTo, dtMs)))
    coasting = true
  }
  const glideTo = (target: number) => {
    const to = within(target)
    stop()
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
      held = pulledTo(focus) + reach(event)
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
        standAt(stretched(held - reach(event)))
        moves = [...recentMoves(moves, event.timeStamp), { at: event.timeStamp, focus }]
      },
      end(release) {
        press = null
        if (held === null) {
          if (release) options.onTap?.(focus + reach(release))
          return
        }
        options.onCarry?.(false)
        const from = release ? recentMoves(moves, release.timeStamp)[0] : undefined
        const hasSpeed = release && from && release.timeStamp > from.at
        coast(hasSpeed ? (focus - from.focus) / (release.timeStamp - from.at) : 0)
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
