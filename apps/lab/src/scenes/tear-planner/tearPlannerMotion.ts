// Sheet motion — the top sheet's state from frame to frame: resting,
// lifted under the hand, settling back, torn by the Tear off button, or
// falling once the perforation has let go.
//
// One mutable object, stepped once per rendered frame by whichever sheet
// rig draws first, so both rigs read the same fold in the same frame: the
// sheet on top deforms by it and the sheet beneath shades by it.
import { HOLE_PITCH_PX, PERFORATION_SLACK_PX, foldPoint, solveFold, type Fold } from './tearPlannerFoldLaw'

export type SheetMode = 'rest' | 'hover' | 'drag' | 'settle' | 'auto' | 'fall'

interface Vec { x: number; y: number }

/** How a sheet lies and answers a hand, in px from its flat corner. The defaults lie flat and move only with the hand. */
export interface HandFeel {
  /** Where the corner rests. */
  readonly rest: Vec
  /** How far a press alone lifts the corner. */
  readonly hold: Vec
  /** A page torn free stays in the hand until it lets go. */
  readonly carries: boolean
}

const PLAIN_FEEL: HandFeel = { rest: { x: 0, y: 0 }, hold: { x: 0, y: 0 }, carries: false }

export interface SheetFall {
  /** Where the hand was when the page came free, while it still holds the page. */
  heldFrom: Vec | null
  /** Seconds since the hand let go. */
  loose: number
  /** The angle the page had when the hand let go. */
  lean: number
  x: number
  y: number
  vx: number
  vy: number
  spin: number
  vspin: number
  age: number
}

export interface SheetReading {
  readonly mode: SheetMode
  /** Distance from the corner to where it is drawn, in mm at 4 px per mm. */
  readonly liftMm: number
  readonly holesTorn: number
  readonly holesTotal: number
}

/**
 * Where the Tear off button's hand ends, as fractions of the sheet: up and
 * to the left, further than any sheet needs to come off.
 */
const AUTO_HAND_END = { x: 0.3, y: 0.45 }
/** How long the Tear off button's hand takes to get there. The sheet comes off after 0.7 to 0.95 s. */
const AUTO_TEAR_MS = 1150
/** Gravity on a falling sheet, in px/s². */
const FALL_GRAVITY = 2600
/**
 * A sheet's fall speed through air, in px/s. Paper this light reaches it
 * within a few tenths of a second, so it drifts down instead of dropping.
 */
const FALL_TERMINAL = 1100
/** Fall speed a sheet keeps from the hand, as a fraction of the hand's speed. */
const FALL_KEEPS_HAND = 0.35
/** How far a falling sheet rocks either side, in radians (about 20°), and how fast. */
const FALL_SWAY = { angle: 0.35, rate: 4.2 }
/**
 * The longest step the paper springs integrate in one go. Semi-implicit Euler
 * is stable while ω·h < 2; the settle spring's ω is √260 = 16 rad/s, so a
 * 100 ms frame step (decisions.md #114) taken whole sits at 1.6 and rings.
 */
const MAX_SPRING_STEP_S = 1 / 120
/**
 * A moving point counts as arrived this close to its target, in px, and this
 * slow, in px/s. Under half a CSS pixel, the jump from stopping cannot be
 * seen; at 6 px/s the next 60 Hz frame would move it a tenth of a pixel.
 */
const ARRIVED = { px: 0.4, speed: 6 }
const SPRINGS = {
  hover: { stiffness: 260, damping: 0.8 },
  settle: { stiffness: 260, damping: 1 },
  fall: { stiffness: 30, damping: 0.9 },
}

/**
 * The share of the perforation that tears under the hand. Past it the paper
 * still holding is too short to carry the pull, and the tear runs on by itself
 * across a whole sheet's width in `TEAR_RUNS_S` seconds.
 */
const GIVES_WAY = 0.5
const TEAR_RUNS_S = 0.3

/** The resting corner lifts this far toward the hand when the pointer is over it, in px. */
const HOVER_LIFT = { x: -18, y: -16 }
/** The lifting corner: page points this close to the bottom-right corner, in px. 84 px is 21 mm at the readout's 4 px per mm, a thumb's width. */
export const GRAB_RADIUS = 84

export interface SheetState {
  readonly width: number
  readonly height: number
  mode: SheetMode
  /** Which of the two live pages is on top. */
  topIndex: 0 | 1
  hand: Vec
  /** From the pointer to the hand: a press anywhere in the grab zone holds the corner where it is drawn. */
  handOffset: Vec
  /** Where the held point is drawn: the hand, followed with a short lag. */
  shown: Vec
  shownVel: Vec
  handVel: Vec
  tearFront: number
  fold: Fold | null
  fall: SheetFall | null
  stageHeight: number
  clock: number
  autoStart: number
  lastTime: number
  timeScale: number
  version: number
  onTurn: (() => void) | null
  view: { cx: number; cy: number; distance: number }
  lastReading: string
  /**
   * The hand has let go during a drag. The drawn point trails the hand, so
   * it first finishes the hand's last travel, then the paper springs back.
   */
  letGo: boolean
}

/** A sheet's motion, at rest with page `topIndex` on top and `torn` of its perforation open, 0 to 1. */
export function createSheetMotion(width: number, height: number, { topIndex = 0, torn = 0, feel = PLAIN_FEEL }: { topIndex?: 0 | 1; torn?: number; feel?: HandFeel } = {}) {
  const corner: Vec = { x: width - 2, y: height - 2 }
  const restAt: Vec = { x: corner.x + feel.rest.x, y: corner.y + feel.rest.y }
  const restsLifted = feel.rest.x !== 0 || feel.rest.y !== 0
  const holesTotal = Math.floor(width / HOLE_PITCH_PX)
  const m: SheetState = {
    width,
    height,
    // A corner that rests lifted rises there from flat, so the drawn sheet starts as the page it replaces.
    mode: restsLifted ? 'settle' : 'rest',
    topIndex,
    hand: { ...corner },
    handOffset: { x: 0, y: 0 },
    shown: { ...corner },
    shownVel: { x: 0, y: 0 },
    handVel: { x: 0, y: 0 },
    tearFront: width * (1 - torn),
    fold: null,
    fall: null,
    stageHeight: 900,
    /** Motion time, in seconds: frame time scaled by `timeScale`. */
    clock: 0,
    /** Clock reading when the Tear off button started; -1 until the next frame reads it. */
    autoStart: -1,
    lastTime: -1,
    /** Slows every motion for frame captures (`?slowmo=N` gives 1 / N). */
    timeScale: 1,
    version: 0,
    onTurn: null,
    /** The camera, in page px: the screen centre and the eye's distance from the page. */
    view: { cx: width / 2, cy: height / 2, distance: 1600 },
    lastReading: '',
    letGo: false,
  }

  const atRest = () => {
    m.mode = 'rest'
    m.letGo = false
    m.shown = { ...restAt }
    m.hand = { ...restAt }
    m.shownVel = { x: 0, y: 0 }
  }

  let reading: SheetReading = { mode: 'rest', liftMm: 0, holesTorn: 0, holesTotal }
  const readers = new Set<() => void>()

  function read() {
    const next: SheetReading = {
      mode: m.mode,
      liftMm: Math.hypot(m.shown.x - corner.x, m.shown.y - corner.y) / 4,
      holesTorn: Math.round((width - m.tearFront) / HOLE_PITCH_PX),
      holesTotal,
    }
    const key = `${next.mode}|${Math.round(next.liftMm)}|${next.holesTorn}`
    if (key !== m.lastReading) {
      m.lastReading = key
      reading = next
      for (const reader of readers) reader()
    }
  }

  function resetSheet() {
    m.fold = null
    m.fall = null
    m.tearFront = width
    m.handVel = { x: 0, y: 0 }
    m.version++
    atRest()
    if (restsLifted) {
      m.shown = { ...corner }
      m.mode = 'settle'
    }
    read()
  }

  function turnPage() {
    m.topIndex = m.topIndex === 0 ? 1 : 0
    resetSheet()
    m.onTurn?.()
    changed()
  }

  /**
   * Input changed the sheet. The next frame steps it even if it shares the
   * last frame's time, and the reading shows the new mode at once.
   */
  function changed() {
    m.lastTime = -1
    read()
  }

  function startFall() {
    const heldFrom = feel.carries && m.mode === 'drag' && !m.letGo ? { ...m.hand } : null
    m.mode = 'fall'
    m.letGo = false
    m.shownVel = { x: 0, y: 0 }
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
    m.fall = {
      heldFrom,
      loose: 0,
      lean: 0,
      x: 0,
      y: 0,
      // A flick upward lifts the sheet only a little: it is torn free, not thrown.
      vx: clamp(m.handVel.x * FALL_KEEPS_HAND, -420, 420),
      vy: clamp(m.handVel.y * FALL_KEEPS_HAND, -200, 300),
      spin: 0,
      vspin: m.handVel.x < 0 ? -1 : 1,
      age: 0,
    }
  }

  /** Moves a torn page with the hand that still holds it, leaning a little into its speed. */
  function stepCarried(f: SheetFall, heldFrom: Vec, dt: number): boolean {
    // Past this age the torn page is fully off the pad and its shadow fully open.
    f.age = Math.min(0.6, f.age + dt)
    const k = 1 - Math.exp(-dt * 30)
    const dx = (m.hand.x - heldFrom.x - f.x) * k
    const dy = (m.hand.y - heldFrom.y - f.y) * k
    f.x += dx
    f.y += dy
    const perSecond = 1 / Math.max(dt, 1e-3)
    f.vx = f.vx * 0.6 + dx * perSecond * 0.4
    f.vy = f.vy * 0.6 + dy * perSecond * 0.4
    const leanTo = Math.max(-0.14, Math.min(0.14, f.vx * 0.00025))
    f.spin += (leanTo - f.spin) * (1 - Math.exp(-dt * 10))
    m.version++
    read()
    return f.age < 0.6 || Math.hypot(f.vx, f.vy) > ARRIVED.speed || Math.abs(f.spin) > 0.002
  }

  /** The hand lets a carried page go: it leaves at the hand's speed. */
  function dropCarried(f: SheetFall) {
    const within = (v: number, most: number) => Math.min(most, Math.max(-most, v))
    f.heldFrom = null
    f.lean = f.spin
    f.vx = within(f.vx, 900)
    f.vy = within(f.vy, 900)
    f.vspin = f.vx < 0 ? -1 : 1
  }

  /** Steps a falling sheet; swaps the pages once it is off the stage. */
  function stepFall(f: SheetFall, dt: number): boolean {
    if (f.heldFrom) return stepCarried(f, f.heldFrom, dt)
    f.age += dt
    f.loose += dt
    // Gravity against air drag, which sets the terminal speed.
    f.vy += FALL_GRAVITY * (1 - f.vy / FALL_TERMINAL) * dt
    // The sheet rocks as it falls, and each rock carries it sideways.
    const rock = FALL_SWAY.angle * Math.sin(f.loose * FALL_SWAY.rate) * Math.min(1, f.loose * 2)
    f.vx = f.vx * Math.exp(-2.2 * dt) + rock * 520 * dt
    f.x += f.vx * dt
    f.y += f.vy * dt
    f.spin = f.vspin * rock + f.lean * Math.exp(-3 * f.loose)
    // Free of the binding and the hand, the curl springs flat.
    follow(corner, dt)
    const flat = solveFold(corner.x, corner.y, m.shown.x, m.shown.y, 0, m, false)
    m.fold = flat.fold
    m.version++
    const gone = f.y > m.stageHeight + 160 || f.loose > 2.4
    if (gone) turnPage()
    else read()
    return !gone || m.mode !== 'rest'
  }

  /** Where the held point is heading this frame. */
  function targetFor(mode: SheetMode): Vec {
    if (mode === 'auto') {
      if (m.autoStart < 0) m.autoStart = m.clock
      const t = Math.min(1, ((m.clock - m.autoStart) * 1000) / AUTO_TEAR_MS)
      const ease = t * t * (3 - 2 * t)
      m.hand = {
        x: corner.x + (AUTO_HAND_END.x * width - corner.x) * ease,
        y: corner.y + (AUTO_HAND_END.y * height - corner.y) * Math.pow(ease, 0.8),
      }
      return m.hand
    }
    if (mode === 'hover') return { x: restAt.x + HOVER_LIFT.x, y: restAt.y + HOVER_LIFT.y }
    if (mode === 'settle') return restAt
    return m.hand
  }

  /** Moves the drawn point toward `target`: a hand leads directly, paper springs back. */
  function follow(target: Vec, dt: number) {
    const prev = { ...m.shown }
    if (m.mode === 'drag' || m.mode === 'auto') {
      const k = 1 - Math.exp(-dt * 30)
      m.shown = { x: m.shown.x + (target.x - m.shown.x) * k, y: m.shown.y + (target.y - m.shown.y) * k }
    } else {
      // A falling sheet has nothing to press it flat, so it unrolls slowly.
      const spring = SPRINGS[m.mode === 'hover' || m.mode === 'fall' ? m.mode : 'settle']
      const stiffness = spring.stiffness
      const damping = 2 * spring.damping * Math.sqrt(stiffness)
      const substeps = Math.max(1, Math.ceil(dt / MAX_SPRING_STEP_S))
      const h = dt / substeps
      let { x, y } = m.shown
      for (let i = 0; i < substeps; i++) {
        m.shownVel.x += ((target.x - x) * stiffness - m.shownVel.x * damping) * h
        m.shownVel.y += ((target.y - y) * stiffness - m.shownVel.y * damping) * h
        x += m.shownVel.x * h
        y += m.shownVel.y * h
      }
      m.shown = { x, y }
    }
    const vx = (m.shown.x - prev.x) / Math.max(dt, 1e-3)
    const vy = (m.shown.y - prev.y) / Math.max(dt, 1e-3)
    m.handVel = { x: m.handVel.x * 0.6 + vx * 0.4, y: m.handVel.y * 0.6 + vy * 0.4 }
  }

  /**
   * Solves the roll for a hand seen at `target`. A lifted point is drawn
   * nearer the camera, so perspective moves it outward from the view's
   * centre; the hand is moved back by that shift, and by nothing else. Where
   * the perforation holds the paper short of the hand, the paper stays short.
   * When this step also made up that shortfall, it pulled the hand past the
   * pointer: a 16 px pull tore 241 px of the 420 px perforation (2026-12-16).
   */
  function solveAt(target: Vec, pulling: boolean) {
    let solved = solveFold(corner.x, corner.y, target.x, target.y, m.tearFront, m, pulling)
    for (let i = 0; i < 3 && solved.fold; i++) {
      const p = foldPoint(corner.x, corner.y, solved.fold)
      const nearer = m.view.distance / Math.max(1, m.view.distance - (p.z ?? 0)) - 1
      const aimX = target.x - (p.x - m.view.cx) * nearer
      const aimY = target.y - (p.y - m.view.cy) * nearer
      solved = solveFold(corner.x, corner.y, aimX, aimY, m.tearFront, m, pulling)
    }
    return solved
  }

  /** Past `GIVES_WAY` the rest of the perforation lets go by itself, as long as the corner is pulled past the slack. */
  function runsOn(): boolean {
    const pulled = Math.hypot(Math.max(0, corner.x - m.shown.x), Math.max(0, corner.y - m.shown.y))
    return 1 - m.tearFront / width >= GIVES_WAY && pulled > PERFORATION_SLACK_PX
  }

  function solve(dt: number) {
    const pulling = m.mode === 'drag' || m.mode === 'auto'
    const solved = solveAt(m.shown, pulling)
    m.fold = solved.fold
    m.tearFront = solved.tearFront
    if (pulling && runsOn()) m.tearFront = Math.max(0, m.tearFront - (width / TEAR_RUNS_S) * dt)
    m.version++
  }

  /**
   * The paper leaves the hand at the hand's own speed, and heads for the pad
   * no faster than its spring can stop it there: the pad is behind the paper,
   * so a corner that swung past its place would lie flat against it, then lift
   * again (2026-12-29: flat in one frame from 71 px a frame, still for 200 ms,
   * then up 15 px).
   */
  function settle() {
    const fastest = Math.sqrt(SPRINGS.settle.stiffness)
    m.letGo = false
    m.shownVel = {
      x: Math.min(m.handVel.x, fastest * Math.max(0, restAt.x - m.shown.x)),
      y: Math.min(m.handVel.y, fastest * Math.max(0, restAt.y - m.shown.y)),
    }
    m.mode = 'settle'
  }

  let moving = false

  const arrived = (target: Vec) =>
    Math.hypot(target.x - m.shown.x, target.y - m.shown.y) < ARRIVED.px && Math.hypot(m.shownVel.x, m.shownVel.y) < ARRIVED.speed

  /**
   * Steps the sheet by the canvas frame step `stepS` (seconds) for the frame
   * drawn at `time`; a second call for the same frame does nothing. Returns
   * whether it is still moving.
   */
  function advance(time: number, stepS: number): boolean {
    if (time === m.lastTime) return moving
    moving = step(Math.max(0, stepS) * m.timeScale)
    m.lastTime = time
    return moving
  }

  function step(dt: number): boolean {
    m.clock += dt
    if (m.mode === 'rest') {
      read()
      return false
    }
    if (m.fall) return stepFall(m.fall, dt)

    const target = targetFor(m.mode)
    follow(target, dt)
    solve(dt)

    let settled = false
    if (m.tearFront <= 0) {
      startFall()
    } else if (m.letGo && !runsOn() && Math.hypot(m.hand.x - m.shown.x, m.hand.y - m.shown.y) < ARRIVED.px) {
      settle()
    } else if (m.mode === 'settle') {
      settled = arrived(restAt)
      if (settled) {
        atRest()
        m.fold = restsLifted ? solveAt(restAt, false).fold : null
      }
    } else if (m.mode === 'hover' || (m.mode === 'drag' && !m.letGo)) {
      // A corner lifted under a still pointer, or held by a still hand, needs no more frames.
      settled = arrived(target) && !(m.mode === 'drag' && runsOn())
    }
    read()
    return !settled
  }

  return {
    state: m,
    /** The latest reading, changed once per whole millimetre of lift, hole torn or mode. */
    reading: (): SheetReading => reading,
    subscribeReading(reader: () => void): () => void {
      readers.add(reader)
      return () => readers.delete(reader)
    },
    advance,
    turnPage,
    returnToPage() {
      if (m.mode === 'auto' || m.mode === 'fall') turnPage()
      else resetSheet()
    },
    onSheet: (x: number, y: number): boolean => x >= 0 && x <= width && y >= 0 && y <= height,
    /** Is this point, in the flat sheet's px, on the part of the sheet a hand would lift? */
    inGrabZone(x: number, y: number): boolean {
      const onSheet = x >= 0 && x <= width && y >= 0 && y <= height
      return onSheet && Math.hypot(width - x, height - y) < GRAB_RADIUS
    },
    /** Lifts the resting corner toward a pointer over it, or lets it back down. Returns whether the sheet changed. */
    hover(on: boolean): boolean {
      if (m.mode === 'rest' && on) {
        m.mode = 'hover'
        changed()
        return true
      }
      if (m.mode === 'hover' && !on) {
        m.mode = 'settle'
        changed()
        return true
      }
      return false
    },
    /**
     * A hand presses the grab zone at this point, in the flat sheet's px. It
     * holds the corner where the corner is drawn, which then moves with the
     * hand, whether the sheet is flat, hovered, springing back or coasting
     * after a release. The roll lifts all paper past its crease, so a held
     * point needs the paper ahead of it: from a point 50 px in from the
     * corner, a 2 px pull flipped the far corner 571 px (2026-12-16).
     */
    grabAt(x: number, y: number) {
      if (m.mode === 'fall' || m.mode === 'auto') return
      m.handOffset = { x: m.shown.x - x + feel.hold.x, y: m.shown.y - y + feel.hold.y }
      m.hand = { x: x + m.handOffset.x, y: y + m.handOffset.y }
      m.shownVel = { x: 0, y: 0 }
      m.letGo = false
      m.mode = 'drag'
      changed()
    },
    moveHand(x: number, y: number) {
      if (!m.fall?.heldFrom && (m.mode !== 'drag' || m.letGo)) return
      m.hand = { x: x + m.handOffset.x, y: y + m.handOffset.y }
      m.lastTime = -1
    },
    /**
     * The hand lets go. When the drawn point still lags a pull that would tear
     * further, it finishes that travel first; otherwise the sheet springs back
     * now. Returns whether the sheet was held.
     */
    release(): boolean {
      if (m.fall?.heldFrom) {
        dropCarried(m.fall)
        changed()
        return true
      }
      if (m.mode !== 'drag' || m.letGo) return false
      const atHand = solveAt(m.hand, true)
      if (atHand.tearFront < m.tearFront || runsOn()) m.letGo = true
      else settle()
      changed()
      return true
    },
    /**
     * A held drag was interrupted, by a lost pointer or the window losing
     * focus: spring back, tearing nothing more. A release already coasting
     * finishes. Returns whether the sheet was held.
     */
    cancel(): boolean {
      if (m.fall?.heldFrom) {
        dropCarried(m.fall)
        changed()
        return true
      }
      if (m.mode !== 'drag' || m.letGo) return false
      settle()
      changed()
      return true
    },
    tearOff() {
      if (m.mode === 'fall' || m.mode === 'auto') return
      m.letGo = false
      m.shown = { ...corner }
      m.autoStart = -1
      m.mode = 'auto'
      changed()
    },
  }
}

export type SheetMotion = ReturnType<typeof createSheetMotion>
