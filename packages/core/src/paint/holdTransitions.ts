// Hold transitions — the transitions a page hold's own writes and its blur
// start, finished at once so the held or released content shows its end state.
//
// The law: a hold and a release each finish the visibility and display
// transitions their own writes start: held `transition: all` content would
// stay visible for the transition's length, and released content would stay
// hidden until its clock moved. A blur the hold makes has its transitions
// finished too, and remembered until each reports its end, so a listener can
// tell them from the page's.
//
// The fault: a release that left its transition running kept a landed
// `transition: all 1s` form computing hidden, and a click just after landing
// missed it (gate:gpu, hosted CI, 2026-12-12).
//
// Ownership: pageHold.ts calls these as it holds, releases and lifts, and
// answers isPageHoldTransition from them.

/** The properties a hold writes that a transition can run on. */
export const HOLD_TRANSITIONS = new Set(['visibility', 'display', 'opacity'])

/** Lifted elements whose put-back hold may start a transition at the next style update. */
const unsettled = new Set<HTMLElement>()
let settleScheduled = false
let batchDepth = 0
const batchedSettle = new Set<HTMLElement>()

/** The transitions running in `element` and its subtree, each with its property and target. */
function* transitionsIn(element: HTMLElement): Generator<{ readonly animation: Animation; readonly property: string; readonly target: Element | null }> {
  for (const animation of element.getAnimations({ subtree: true })) {
    if (!('transitionProperty' in animation)) continue
    const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null
    yield { animation, property: String(animation.transitionProperty), target }
  }
}

/** Settles `element`'s hold transitions immediately, bypassing any active batch. */
export function settleTransitionsNow(element: HTMLElement): void {
  for (const { animation, property, target } of transitionsIn(element)) {
    if (property === 'visibility' || (HOLD_TRANSITIONS.has(property) && target === element)) animation.finish()
  }
}

/**
 * Ends the transitions the hold's own writes start, so they show their end
 * value now: visibility in `element` and its subtree, since it inherits,
 * and display and opacity on `element` alone, since neither does and a
 * descendant's own transition of either is the page's.
 * Inside `batchHoldTransitions`, defers the `getAnimations()` query until the
 * batch closes so N consecutive holds trigger one style recalc instead of N.
 */
export function settleTransitions(element: HTMLElement): void {
  if (batchDepth > 0) {
    batchedSettle.add(element)
    return
  }
  settleTransitionsNow(element)
}

/** Drains every `settleTransitions` call queued inside an active batch immediately. */
export function flushHoldTransitions(): void {
  if (batchedSettle.size === 0) return
  const elements = [...batchedSettle]
  batchedSettle.clear()
  for (const element of elements) {
    try {
      settleTransitionsNow(element)
    } catch (err) {
      queueMicrotask(() => globalThis.reportError(err))
    }
  }
}

/** Runs `run` and flushes every `settleTransitions` call queued inside it in one synchronous pass. */
export function batchHoldTransitions(run: () => void): void {
  batchDepth += 1
  try {
    run()
  } finally {
    batchDepth -= 1
    if (batchDepth === 0) flushHoldTransitions()
  }
}

/**
 * A lift's read updated style with the content shown, so putting the hold
 * back starts a transition at the next style update. That update runs before
 * the frame paints, and finishing there costs no style update of its own,
 * for each element `isHeld` still holds then.
 */
export function settleBeforePaint(element: HTMLElement, isHeld: (element: HTMLElement) => boolean): void {
  unsettled.add(element)
  if (settleScheduled) return
  settleScheduled = true
  requestAnimationFrame(() => {
    settleScheduled = false
    for (const held of unsettled) if (isHeld(held)) settleTransitions(held)
    unsettled.clear()
  })
}

/** The transitions a hold's blur started and finished, by target, until each reports its end. */
const finishedByHold = new WeakMap<Element, Set<string>>()

/**
 * Blurs `focused` and finishes the transitions the blur started in
 * `element`, so a copy read during the hold sees where the blurred page
 * settles rather than a frame of the way there.
 */
export function blurSettled(element: HTMLElement, focused: HTMLElement): void {
  const running = new Set(element.getAnimations({ subtree: true }))
  focused.blur()
  for (const { animation, property, target } of transitionsIn(element)) {
    if (running.has(animation)) continue
    if (target) {
      const finished = finishedByHold.get(target) ?? new Set<string>()
      finished.add(property)
      finishedByHold.set(target, finished)
    }
    animation.finish()
  }
}

/**
 * Whether `property` on `target` is a transition a hold's blur started and
 * finished; forgets it once its end or cancel event arrives.
 */
export function takeBlurFinished(target: Element, property: string, eventType: string): boolean {
  const finished = finishedByHold.get(target)
  if (!finished?.has(property)) return false
  if (eventType === 'transitionend' || eventType === 'transitioncancel') finished.delete(property)
  return true
}
