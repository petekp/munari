// Content press — whether a press on a Surface's live content is still down, so
// neither the content nor the side that hears it changes under the press.
//
// The law: while a press that began on the live root is down, a lift does not
// move the root ahead of the crossing, and a landing does not hand the content
// back to the page. Both wait for the release and for the click it produces
// (decisions.md #133). A mouse release that produces no click ends one task later.
// So does a touch's, unless the touch landed during a scroll. The relay then presses
// the content from the browser's click, so that touch waits up to TAP_CLICK_WITHIN_MS
// for it.
//
// A press counts when it is trusted, which is one on the page copy or on the
// native route's host, or when the relay dispatched it from a press on the
// canvas. The two lose their clicks differently. Chrome sends no click when the
// button moved between the press and the release. A relayed press dies when the
// canvas stops hearing before the release.
//
// The fault: a lift moved the live root into its capture root at whatever
// moment the scene's part was published, 34 to 376 ms after the request on
// the M2. A press that spanned the move got its pointerdown and pointerup on
// the same button, one outside the capture root and one inside, and Chrome
// dispatched no click: 4 of 4 such presses lost theirs, 0 of 21 others did
// (gate:lifting-pointer held 300 ms per press, 2026-12-16). CI's slow input
// dispatch stretched the gate's own click across the move once
// (run 49880832643). Presses held across a landing lost all 58 of 58 clicks,
// on both bindings and both capture engines (M2, Chrome 159, 2026-12-21).
//
// The browser's own click ends the wait, because a task after the release can
// come late. A relayed press gets that click on the canvas, after the relayed one.
// Chrome runs input ahead of timers: under a click every 1 ms, 7,119 of 8,562
// such timers were restarted by the card's next release before they ran, and
// four cards that nobody held down stayed in the scene for 15 s
// (gate:stress-page, M2, 2026-12-21).
//
// A release the page never hears still ends the press: a trusted pointermove
// with no button down, the window losing focus, or the page being hidden. An
// element's own blur reaches a capture listener on the window too, and does not
// end it: the blur a landing causes ended the press it should have waited for.
//
// Ownership: each binding decides when to move the live root and when to land;
// this module only says whether that has to wait, and calls back once it can go.

import { useCallback, useLayoutEffect, useRef } from 'react'
import { isRelayed, lastPointerPlace, type CrossingState } from '@munari/core'
import { TAP_CLICK_WITHIN_MS, followTap } from '../tapWait'
import { useLatest } from '../useLatest'

interface LandingHolder {
  holdLanding(pressing: () => boolean): () => void
}

export interface ContentPress {
  /** Whether a press that began on the content is down, or its click is still due. */
  readonly pressing: () => boolean
  readonly stop: () => void
}

interface HeldPress {
  readonly target: EventTarget | null
  /** Follows a touch whose tap waits for the browser's click; null for any other press. */
  readonly couldTap: ReturnType<typeof followTap> | null
}

/** A released press whose click has not come yet. */
interface DueClick {
  readonly press: HeldPress
  readonly timer: number
}

/** A press on the page is trusted. A relayed one carries the parked content's coordinates, and its real event passed the window just before it. */
function heldPress(e: PointerEvent): HeldPress {
  const { target } = e
  const place = lastPointerPlace()
  const waitsForClick = place?.touchedDuringScroll === true && e.isPrimary && e.button === 0
  if (!waitsForClick) return { target, couldTap: null }
  return { target, couldTap: followTap(e.isTrusted ? e : { clientX: place.x, clientY: place.y }) }
}

const overlaps = (a: EventTarget | null, b: EventTarget | null) =>
  a instanceof Node && b instanceof Node && (a.contains(b) || b.contains(a))

export function watchContentPress(root: HTMLElement, released?: () => void): ContentPress {
  const doc = root.ownerDocument
  const win = doc.defaultView ?? window
  const down = new Map<number, HeldPress>()
  const clickDue = new Map<number, DueClick>()
  const subscriptions = new AbortController()
  const options = { capture: true, signal: subscriptions.signal }
  const pressing = () => down.size > 0 || clickDue.size > 0
  const finish = () => {
    if (!subscriptions.signal.aborted && !pressing()) released?.()
  }
  const forgetClick = (pointerId: number) => {
    win.clearTimeout(clickDue.get(pointerId)?.timer)
    return clickDue.delete(pointerId)
  }
  const waitForClick = (pointerId: number, press: HeldPress, withinMs: number) => {
    forgetClick(pointerId)
    const timer = win.setTimeout(() => {
      clickDue.delete(pointerId)
      finish()
    }, withinMs)
    clickDue.set(pointerId, { press, timer })
  }
  const endWithoutClick = (pointerId: number) => {
    if (down.delete(pointerId)) win.setTimeout(finish, 0)
  }
  const endAll = () => {
    for (const pointerId of [...down.keys()]) endWithoutClick(pointerId)
  }
  // The real release starts a tap's wait. The relayed one follows it, and says
  // when the finger lifted off the element it pressed.
  const release = (e: PointerEvent) => {
    const press = down.get(e.pointerId)
    if (press) {
      down.delete(e.pointerId)
      const isTap = e.isTrusted && press.couldTap?.(e) === true
      waitForClick(e.pointerId, press, isTap ? TAP_CLICK_WITHIN_MS : 0)
      return
    }
    const due = clickDue.get(e.pointerId)
    if (due?.press.couldTap && !overlaps(due.press.target, e.target)) waitForClick(e.pointerId, due.press, 0)
  }
  // On iOS the second click of a double tap does not carry its touch's pointerId,
  // and older Safari sends none, so a click no press owns ends every touch's wait.
  const endAtClick = (e: MouseEvent) => {
    const owned = e instanceof PointerEvent && clickDue.has(e.pointerId) ? [e.pointerId] : null
    const ended = owned ?? [...clickDue].filter(([, { press }]) => press.couldTap).map(([pointerId]) => pointerId)
    for (const pointerId of ended) forgetClick(pointerId)
    if (ended.length > 0) win.setTimeout(finish, 0)
  }
  const isUserInput = (e: PointerEvent) => e.isTrusted || isRelayed(e)
  root.addEventListener('pointerdown', (e) => {
    if (!isUserInput(e)) return
    forgetClick(e.pointerId)
    down.set(e.pointerId, heldPress(e))
  }, options)
  // The pointer gates stop a claimed pointer's events at the document, so the
  // listeners that end a press sit on the window, which hears them first.
  win.addEventListener('pointerup', (e) => {
    if (isUserInput(e)) release(e)
  }, options)
  win.addEventListener('click', (e) => {
    if (e.isTrusted) endAtClick(e)
  }, options)
  win.addEventListener('pointercancel', (e) => {
    if (!isUserInput(e)) return
    const due = clickDue.get(e.pointerId)
    if (due) waitForClick(e.pointerId, due.press, 0)
    endWithoutClick(e.pointerId)
  }, options)
  win.addEventListener('pointermove', (e) => {
    if (!e.isTrusted) return
    if (e.buttons === 0) endWithoutClick(e.pointerId)
    else down.get(e.pointerId)?.couldTap?.(e)
  }, options)
  win.addEventListener('blur', (e) => {
    if (e.target === win) endAll()
  }, options)
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'hidden') endAll()
  }, options)
  return {
    pressing,
    stop: () => {
      subscriptions.abort()
      down.clear()
      for (const pointerId of [...clickDue.keys()]) forgetClick(pointerId)
    },
  }
}

/**
 * The crossing after a frame that took it from `before` to `next`. A landing
 * whose next step hands the content to the page stays as it is while a press on
 * the content is down, so the scene goes on drawing and hearing it.
 */
export function landingAfterPress(before: CrossingState, next: CrossingState, pressing: () => boolean): CrossingState {
  const handsBack = before.phase === 'landing' && next.phase === 'page'
  return handsBack && pressing() ? before : next
}

/** The press checks of every part of one Surface: a press on any of them holds the landing. */
export function createLandingHold() {
  const checks = new Set<() => boolean>()
  // Each is asked, so the waits of several effects run together and not one after another.
  const pressing = () => [...checks].filter((check) => check()).length > 0
  return {
    add(check: () => boolean): () => void {
      checks.add(check)
      return () => { checks.delete(check) }
    },
    apply: (before: CrossingState, next: CrossingState) => landingAfterPress(before, next, pressing),
  }
}

/**
 * Watches presses on `root` and calls `released` a task after the last one
 * ends. The returned function answers whether a press is down now, and the
 * store holds a landing on it.
 */
export function useContentPress(store: LandingHolder, root: HTMLElement | null, released: () => void): () => boolean {
  const releasedRef = useLatest(released)
  const press = useRef<ContentPress | null>(null)
  useLayoutEffect(() => {
    if (!root) return
    const watched = watchContentPress(root, () => releasedRef.current())
    press.current = watched
    return () => {
      watched.stop()
      if (press.current === watched) press.current = null
    }
  }, [root, releasedRef])
  const pressing = useCallback(() => press.current?.pressing() ?? false, [])
  useLayoutEffect(() => store.holdLanding(pressing), [store, pressing])
  return pressing
}
