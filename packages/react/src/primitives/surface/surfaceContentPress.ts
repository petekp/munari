// Content press — whether a press on a Surface's live content is still down, so
// neither the content nor the side that hears it changes under the press.
//
// The law: while a press that began on the live root is down, a lift does not
// move the root ahead of the crossing, and a landing does not hand the content
// back to the page. Both wait for the release and for the click it produces
// (decisions.md #133). A release that produces no click ends one task later.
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
import { isRelayed, type CrossingState } from '@munari/core'
import { useLatest } from '../useLatest'

interface LandingHolder {
  holdLanding(pressing: () => boolean): () => void
}

export interface ContentPress {
  /** Whether a press that began on the content is down, or its click is still due. */
  readonly pressing: () => boolean
  readonly stop: () => void
}

export function watchContentPress(root: HTMLElement, released?: () => void): ContentPress {
  const doc = root.ownerDocument
  const win = doc.defaultView ?? window
  const down = new Set<number>()
  // Released presses whose click has not come yet, each with its own release's token.
  const clickDue = new Map<number, symbol>()
  const subscriptions = new AbortController()
  const options = { capture: true, signal: subscriptions.signal }
  const pressing = () => down.size > 0 || clickDue.size > 0
  const end = (pointerId: number, clickMayFollow: boolean) => {
    if (!down.delete(pointerId)) return
    const release = Symbol()
    if (clickMayFollow) clickDue.set(pointerId, release)
    win.setTimeout(() => {
      if (subscriptions.signal.aborted) return
      if (clickDue.get(pointerId) === release) clickDue.delete(pointerId)
      if (!pressing()) released?.()
    }, 0)
  }
  const endAll = () => {
    for (const pointerId of [...down]) end(pointerId, false)
  }
  const isUserInput = (e: PointerEvent) => e.isTrusted || isRelayed(e)
  root.addEventListener('pointerdown', (e) => {
    if (!isUserInput(e)) return
    clickDue.delete(e.pointerId)
    down.add(e.pointerId)
  }, options)
  // The pointer gates stop a claimed pointer's events at the document, so the
  // listeners that end a press sit on the window, which hears them first.
  win.addEventListener('pointerup', (e) => {
    if (isUserInput(e)) end(e.pointerId, true)
  }, options)
  win.addEventListener('click', (e) => {
    if (e.isTrusted && e instanceof PointerEvent) clickDue.delete(e.pointerId)
  }, options)
  win.addEventListener('pointercancel', (e) => {
    if (isUserInput(e)) end(e.pointerId, false)
  }, options)
  win.addEventListener('pointermove', (e) => {
    if (e.isTrusted && e.buttons === 0) end(e.pointerId, false)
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
      clickDue.clear()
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
  const pressing = () => [...checks].some((check) => check())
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
