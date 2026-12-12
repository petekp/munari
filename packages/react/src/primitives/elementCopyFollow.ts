// Element copy following — when a kept copy of an element is rebuilt, for
// every binding that draws one (decisions.md #123).
//
// The law: what changes the element's picture from outside it is always
// followed, because it leaves the copy wrong: its size, the document's
// stylesheets, its ancestors' attributes, the window's size and font loads.
// So is the user's own state on it (hover, focus, a value, a scroll) and the
// end of a motion. What the element does on its own is followed as the
// binding asks: every mutation and every running animation ('live'), every
// mutation ('mutations'), or only mutations that answer the user's input
// ('input'). What a page hold writes on the element or an ancestor is not
// followed: the copy reads the page without its holds. One build runs at a
// time; a change during it starts the next one after it.
//
// The fault: the root binding held this law inside its React hook, so the
// /gpu ElementSurface would have needed a second copy of it, and the two
// would drift apart.
//
// Ownership: this module decides when to build. elementCopy.ts builds, and
// each binding places the copy it is handed.

import { createInputWindow, hasRunningMotion, isPageHoldWrite, pageHoldWriting } from '@munari/core'
import { FOREIGN_CAPTURE_SELECTOR } from './elementCopyContract'
import type { ElementCopy } from './elementCopy'

export type ElementCopyFollowing = 'live' | 'mutations' | 'input'

export interface ElementCopyFollowOptions {
  readonly exclude?: string
  /** What the element does on its own that is followed; read at each change. */
  readonly following: () => ElementCopyFollowing
  /** Whether a build may run now. A build it turns down waits for the next change. */
  readonly admit?: () => boolean
  readonly onCopy: (copied: ElementCopy) => void
  /** A build that failed, with the copy module when it loaded, so the error's class can be read. */
  readonly onFailure: (error: Error, copying: typeof import('./elementCopy') | null) => void
}

export interface ElementCopyFollow {
  /** Rebuild the copy at the next frame. */
  refresh(): void
  stop(): void
}

const foreign = (target: EventTarget | Node | null) =>
  target instanceof Element ? target.closest(FOREIGN_CAPTURE_SELECTOR) !== null : false
// What changes the element's picture without mutating it: the user's own
// state on it (hover, focus, a value, a scroll) and the ends of motion.
const EVENTS = ['input', 'change', 'pointerover', 'pointerout', 'pointerdown', 'pointerup', 'focusin', 'focusout', 'scroll', 'load', 'transitionend', 'animationend', 'animationstart', 'transitionrun']

export function followElementCopy(element: HTMLElement, options: ElementCopyFollowOptions): ElementCopyFollow {
  const { exclude, following, admit, onCopy, onFailure } = options
  let frame = 0
  let alive = true
  let building: AbortController | null = null
  let again = false
  const update = async () => {
    frame = 0
    if (!alive) return
    if (building) { again = true; return }
    if (admit && !admit()) return
    const build = new AbortController()
    building = build
    let copying: typeof import('./elementCopy') | null = null
    try {
      copying = await import('./elementCopy')
      const copied = await copying.buildElementCopy(element, { exclude, signal: build.signal })
      if (!alive) return
      onCopy(copied)
      // A running animation is the element moving on its own: followed
      // frame by frame only when live; its end is an event either way.
      if (following() === 'live' && hasRunningMotion(element)) schedule()
    } catch (cause) {
      if (alive && !build.signal.aborted) onFailure(cause instanceof Error ? cause : new Error(String(cause)), copying)
    } finally {
      if (building === build) building = null
      if (again && alive) { again = false; schedule() }
    }
  }
  const schedule = () => { if (alive && !frame) frame = requestAnimationFrame(() => void update()) }
  const onEvent = (event: Event) => {
    if (!foreign(event.target) && !pageHoldWriting()) schedule()
  }
  const resize = new ResizeObserver(schedule)
  const subscriptions = new AbortController()
  resize.observe(element)
  const input = createInputWindow(() => performance.now())
  const stopHearing = input.hear(element, { ignore: foreign })
  const mutations = new MutationObserver(records => {
    const mode = following()
    if (mode === 'input' && !input.isOpen()) return
    if (records.some(record => {
      if (isPageHoldWrite(record)) return false
      const target = record.target instanceof Element ? record.target : record.target.parentElement
      return !foreign(target)
    })) schedule()
  })
  mutations.observe(element, { subtree: true, childList: true, attributes: true, characterData: true })
  const styles = new MutationObserver(records => {
    if (!records.every(isPageHoldWrite)) schedule()
  })
  styles.observe(document.head, { subtree: true, childList: true, attributes: true, characterData: true })
  for (let parent = element.parentElement; parent; parent = parent.parentElement) styles.observe(parent, { attributes: true })
  for (const event of EVENTS) element.addEventListener(event, onEvent, { capture: true, signal: subscriptions.signal })
  window.addEventListener('resize', schedule, { signal: subscriptions.signal })
  document.fonts?.addEventListener('loadingdone', schedule, { signal: subscriptions.signal })
  void update()
  return {
    refresh: schedule,
    stop() {
      alive = false
      building?.abort()
      cancelAnimationFrame(frame)
      resize.disconnect()
      mutations.disconnect()
      styles.disconnect()
      subscriptions.abort()
      stopHearing()
    },
  }
}
