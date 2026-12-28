// Surface touch arbiter — the page keeps the touch-action of the Surface
// content a finger pressed.
//
// The browser picks a touch's panning and zooming at contact from the
// element it hit, before any script hears the press. For content drawn in a
// scene that element is the renderer canvas, or whatever page element lies
// beneath a canvas its pointer gate keeps clear. No style written in
// `pointerdown` can change that gesture. What can is a cancelled
// `touchmove`: Chrome holds a touch's first move for a non-passive listener,
// and a cancelled one keeps the gesture off the compositor. Measured on an M2
// MacBook Pro in headless Chrome 159 with emulated touch, 16 Dec 2026: an
// uncancelled 200 px swipe on the canvas scrolled the page 259 px and gave
// one pointermove then a pointercancel; a cancelled first move gave ten
// pointermoves, a pointerup and no scroll. Chrome dispatches `pointerdown`
// before `touchstart`, so the relay has already found the pressed element
// when the touch starts, and `touchstart` pairs the touch with that press.
//
// Touch events go to the element hit at contact for the whole gesture, even
// once the gate arms the canvas. A finger on a control can hit content lifted over
// the canvas. So the listener is on the document while a gate keeps the canvas
// clear or such a control is near, and on the canvas otherwise. It must exist
// before the touch does: one added at `pointerdown` let 3 of 3 drags scroll in
// Safari while 200 ms tasks ran (iOS 26.2 Simulator, 27 Dec 2026).
//
// The browser asks script before every scroll the listener covers, also far
// from the canvas. Those tasks made Safari wait up to 406 ms, and 4 ms without
// it. So a canvas has the listener only on a device with a touch screen, while
// a Surface that takes presses is near the window and its content restricts
// touch, or a control stands on it (decisions.md #131). One check a frame answers that for the canvas. A
// gesture keeps the listener it began with until its last finger lifts.
//
// A press with no allowance recorded, such as one on empty canvas, cancels
// nothing, so the page still scrolls under a finger that misses every
// Surface. A touch that begins while the page is still flinging reaches
// script uncancellable, and the browser keeps that whole gesture.
//
// A finger held on drawn content also makes Safari select text. The canvas has
// none, so Safari took the text of the whole card behind it: a 1.1 s hold on a
// lifted Postcard selected 119 letters and opened the magnifier. With
// `user-select: none` on the canvas from the press on, it selected nothing. A
// cancelled `selectstart` did not help (iOS 26.2 Simulator, 27 Dec 2026).
//
// Ownership: SurfaceMesh and the /gpu pointer gate record each relayed touch
// press and its release, and each binding's gate says when touches land on the
// page. This module owns the listeners, shared by every Surface on one
// canvas, and the law lives in touchAction.ts beside it.

import { captureEngine, type LandingRect } from '@munari/core'
import { watchContentTouchLimits } from './contentTouchLimits'
import { TOUCH_AUTO, touchAllowanceOf, touchMoveAllowed } from './touchAction'

// The browser reports a scroll late on a busy page, so a card counts as near
// before it arrives. A chosen share of the window's height, not a measured one.
const NEAR_WINDOW = 0.25

interface TouchPress {
  readonly allowed: number
  readonly x: number
  readonly y: number
  /** The `Touch.identifier` of the finger that made this press, once its `touchstart` arrives. */
  touch: number | null
}

/** What a presenter draws on its canvas and hears there. */
export interface SurfaceTouchTarget {
  /** The content a touch on the canvas would press now, or null while this presenter takes no presses. */
  content(): Element | null
  /**
   * Where a finger lands on a control standing on it (surfaceControls.ts), whose
   * press the page never takes, or null for none. It is the page when content can
   * be lifted over the canvas.
   */
  control?(): 'canvas' | 'page' | null
  /** Whether a touch on that content now reaches it through the relay, not from the browser. */
  isRelayed(): boolean
  /** The canvas area its last drawn frame covers, in CSS pixels of a canvas `width` by `height`, or null for none. */
  cover(width: number, height: number): LandingRect | null
}

interface TouchHolder {
  readonly restricts: (hearing: boolean) => boolean
  readonly control: () => 'canvas' | 'page' | null | undefined
  readonly cover: SurfaceTouchTarget['cover']
}

interface TouchArbiter {
  /** Matches on a device with a touch screen. */
  readonly touchScreen: MediaQueryList
  readonly presses: Map<number, TouchPress>
  readonly holders: Set<TouchHolder>
  /** Keeps the canvas unselectable from a finger's press to its release. */
  readonly holdText: (pointerId: number, isDown: boolean) => void
  gates: number
  /** Decides now whether this canvas's touches need the listener, and where. */
  readonly check: () => void
  /** The same in the next frame, once however often it is asked. */
  readonly checkSoon: () => void
}

/** The part of `canvas` in or near the window, relative to the canvas. */
function areaNearWindow(canvas: DOMRect): LandingRect {
  const near = innerHeight * NEAR_WINDOW
  return {
    left: Math.max(0, -near - canvas.left),
    top: Math.max(0, -near - canvas.top),
    right: Math.min(canvas.width, innerWidth + near - canvas.left),
    bottom: Math.min(canvas.height, innerHeight + near - canvas.top),
  }
}

const meet = (a: LandingRect, b: LandingRect) =>
  Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top)

const arbiters = new WeakMap<HTMLCanvasElement, TouchArbiter>()

// Safari reads only the prefixed name, and Chrome treats it as `user-select`.
const USER_SELECT = '-webkit-user-select'

function createArbiter(canvas: HTMLCanvasElement): TouchArbiter {
  const presses = new Map<number, TouchPress>()
  // The fingers of the gesture: each that pressed content, and each that landed while one was down.
  const fingers = new Set<number>()
  let cancelling = false
  let heardOn: GlobalEventHandlers | null = null
  let listening: AbortController | null = null
  let isNeeded = false
  let isNeededOnPage = false
  let following: AbortController | null = null
  let checkFrame = 0

  const holdingText = new Set<number>()
  let ownUserSelect = ''
  const holdText = (pointerId: number, isDown: boolean) => {
    // Content drawn by HTML-in-canvas lies inside the canvas and would inherit this.
    if (isDown && captureEngine().native) return
    const { style } = canvas
    if (holdingText.size === 0) ownUserSelect = style.getPropertyValue(USER_SELECT)
    if (isDown) holdingText.add(pointerId)
    else if (!holdingText.delete(pointerId)) return
    style.setProperty(USER_SELECT, holdingText.size > 0 ? 'none' : ownUserSelect)
  }

  const forget = () => {
    cancelling = false
    fingers.clear()
    presses.clear()
  }
  const pressMadeBy = (touch: Touch) => {
    let nearest: TouchPress | null = null
    let distance = Infinity
    for (const press of presses.values()) {
      if (press.touch !== null) continue
      const apart = Math.hypot(touch.clientX - press.x, touch.clientY - press.y)
      if (apart < distance) [nearest, distance] = [press, apart]
    }
    return nearest
  }
  const onStart = (event: TouchEvent) => {
    // An element removed under a finger takes that finger's `touchend` with it.
    const down = new Set(Array.from(event.touches, (touch) => touch.identifier))
    for (const finger of fingers) if (!down.has(finger)) fingers.delete(finger)
    if (fingers.size === 0) cancelling = false
    for (const touch of Array.from(event.changedTouches)) {
      const press = pressMadeBy(touch)
      if (press) press.touch = touch.identifier
      if (press || fingers.size > 0) fingers.add(touch.identifier)
    }
    if (fingers.size === 0) settle()
  }
  const onMove = (event: TouchEvent) => {
    if (!event.cancelable) return
    if (cancelling) {
      event.preventDefault()
      return
    }
    if (presses.size === 0) return
    let verdict: boolean | null = true
    if (event.touches.length >= 2) {
      for (const press of presses.values()) {
        if (touchMoveAllowed(press.allowed, 0, 0, event.touches.length) === false) verdict = false
      }
    } else {
      const finger = event.touches[0]
      const press = finger && [...presses.values()].find(({ touch }) => touch === finger.identifier)
      if (!finger || !press) return
      verdict = touchMoveAllowed(press.allowed, finger.clientX - press.x, finger.clientY - press.y, 1)
    }
    if (verdict !== false) return
    cancelling = true
    event.preventDefault()
  }
  const onEnd = (event: TouchEvent) => {
    for (const { identifier } of Array.from(event.changedTouches)) {
      fingers.delete(identifier)
      for (const [pointerId, press] of presses) if (press.touch === identifier) presses.delete(pointerId)
    }
    if (fingers.size > 0) return
    forget()
    settle()
  }
  const listenOn = (target: GlobalEventHandlers, signal: AbortSignal) => {
    target.addEventListener('touchstart', onStart, { capture: true, passive: true, signal })
    target.addEventListener('touchmove', onMove, { capture: true, passive: false, signal })
    target.addEventListener('touchend', onEnd, { capture: true, passive: true, signal })
    target.addEventListener('touchcancel', onEnd, { capture: true, passive: true, signal })
  }

  const settle = () => {
    const target = arbiter.gates > 0 || isNeededOnPage ? canvas.ownerDocument : canvas
    const next = isNeeded ? target : null
    if (next === heardOn || fingers.size > 0) return
    listening?.abort()
    heardOn = next
    listening = next && new AbortController()
    if (next && listening) listenOn(next, listening.signal)
    else forget()
  }
  /** A scroll or a resize moves the window over a canvas that draws no frame for it. */
  const followWindow = (shouldFollow: boolean) => {
    if (shouldFollow === (following !== null)) return
    following?.abort()
    following = shouldFollow ? new AbortController() : null
    if (!following) return
    const { signal } = following
    canvas.ownerDocument.addEventListener('scroll', arbiter.checkSoon, { capture: true, passive: true, signal })
    addEventListener('resize', arbiter.checkSoon, { signal })
  }

  const arbiter: TouchArbiter = {
    touchScreen: matchMedia('(any-pointer: coarse)'),
    presses,
    holders: new Set(),
    holdText,
    gates: 0,
    check() {
      cancelAnimationFrame(checkFrame)
      checkFrame = 0
      const hearing = arbiter.touchScreen.matches
      let box: DOMRect | null = null
      let doesRestrict = false
      isNeeded = isNeededOnPage = false
      for (const holder of arbiter.holders) {
        const restricts = holder.restricts(hearing)
        const control = hearing ? holder.control() : null
        if (!restricts && !control) continue
        doesRestrict = true
        if (isNeeded && control !== 'page') continue
        box ??= canvas.getBoundingClientRect()
        const cover = holder.cover(box.width, box.height)
        if (!cover || !meet(cover, areaNearWindow(box))) continue
        isNeeded = true
        isNeededOnPage = control === 'page'
        if (isNeededOnPage) break
      }
      followWindow(doesRestrict)
      settle()
    },
    checkSoon() {
      checkFrame ||= requestAnimationFrame(arbiter.check)
    },
  }
  return arbiter
}

function arbiterOf(canvas: HTMLCanvasElement): TouchArbiter {
  const known = arbiters.get(canvas)
  if (known) return known
  const made = createArbiter(canvas)
  arbiters.set(canvas, made)
  return made
}

/**
 * Says that `canvas` is clear at contact, so its touches land on the page
 * elements beneath it. A pointer gate calls this while it is installed.
 */
export function hearPageTouches(canvas: HTMLCanvasElement): () => void {
  const arbiter = arbiterOf(canvas)
  arbiter.gates++
  arbiter.checkSoon()
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    arbiter.gates--
    arbiter.check()
  }
}

/**
 * Run `press`, which relays a touch press into `root`, and read the pressed
 * content's allowance when the relayed pointerdown reaches `root` in the
 * capture phase. The browser reads touch-action at contact, so a value the
 * content's own pointerdown handlers write must not change the gesture.
 */
export function pressWithTouchAllowance<T>(root: HTMLElement, press: () => T) {
  let allowed = TOUCH_AUTO
  const read = (event: Event) => {
    if (event.target instanceof Element) allowed = touchAllowanceOf(root, event.target)
  }
  root.addEventListener('pointerdown', read, { capture: true, once: true })
  try {
    const result = press()
    return { result, allowed }
  } finally {
    root.removeEventListener('pointerdown', read, { capture: true })
  }
}

/** One presenter's share of its canvas's touch arbiter. */
export interface SurfaceTouchHold {
  /** A relayed touch press on content allowing `allowed` (touchAction.ts bits), at client point (x, y). */
  press(pointerId: number, allowed: number, x: number, y: number): void
  release(pointerId: number): void
  /** The presenter drew a frame, so what it covers or hears may have changed. */
  drew(): void
  dispose(): void
}

export function holdSurfaceTouch(canvas: HTMLCanvasElement, target: SurfaceTouchTarget): SurfaceTouchHold {
  const shared = arbiterOf(canvas)
  const limits = watchContentTouchLimits(shared.checkSoon)
  const holder: TouchHolder = {
    restricts: (hearing) => limits.restricts(hearing ? target.content() : null, target.isRelayed()),
    control: () => target.control?.(),
    cover: target.cover,
  }
  shared.holders.add(holder)
  shared.checkSoon()
  shared.touchScreen.addEventListener('change', shared.checkSoon)
  const mine = new Set<number>()
  let disposed = false
  return {
    press(pointerId, allowed, x, y) {
      limits.doubt()
      if (disposed) return
      mine.add(pointerId)
      shared.holdText(pointerId, true)
      if (allowed !== TOUCH_AUTO) shared.presses.set(pointerId, { allowed, x, y, touch: null })
    },
    release(pointerId) {
      if (!mine.delete(pointerId)) return
      shared.holdText(pointerId, false)
      shared.presses.delete(pointerId)
    },
    drew() {
      if (shared.touchScreen.matches) shared.checkSoon()
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const pointerId of mine) {
        shared.holdText(pointerId, false)
        shared.presses.delete(pointerId)
      }
      mine.clear()
      limits.restricts(null, false)
      shared.holders.delete(holder)
      if (shared.holders.size > 0) return shared.checkSoon()
      shared.touchScreen.removeEventListener('change', shared.checkSoon)
      shared.check()
    },
  }
}
