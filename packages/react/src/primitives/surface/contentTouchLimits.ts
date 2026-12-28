// Content touch limits — whether anything in a Surface's content forbids the
// browser a pan or a pinch.
//
// A declared `touch-action` does on every route. A slider does only while the
// relay hears the finger, because on the native route the browser keeps the page
// still under a slider itself.
//
// The law: one element that declares it is enough, so a look stops at the first
// one and checks that one first the next time. `touch-action` does not
// inherit, so a change to one element's inline style asks about that element
// alone. Any other change can reach other elements through a selector, and asks
// about them all.
//
// Some changes give no sign here: a media query, or a class on an ancestor
// outside the content. The caller reports each touch press with `doubt`, and
// the next answer comes from a new look.
//
// Ownership: this module reads the content's styles and owns the observer on
// it. `surfaceTouchAction.ts` decides when to ask.

import { isDraggedSlider, restrictsTouch } from './touchAction'

// Content that changes a class every frame is looked at four times a second.
const LOOK_INTERVAL_MS = 250

export interface ContentTouchLimits {
  /** Whether `root` or an element in it restricts touch, as of the latest look. Null content restricts nothing and is not watched. */
  restricts(root: Element | null, isRelayed: boolean): boolean
  /** Look again at the next question. */
  doubt(): void
}

const EVERY_CHANGE: MutationObserverInit = { subtree: true, childList: true, attributes: true }

/** `changed` runs when the answer may have changed, so the caller asks again. */
export function watchContentTouchLimits(changed: () => void): ContentTouchLimits {
  let watched: Element | null = null
  let limiting: Element | null = null
  let hasSlider = false
  let stale = false
  let lookedAt = 0
  let nextLook: ReturnType<typeof setTimeout> | null = null
  const restyled = new Set<Element>()

  const observer = new MutationObserver((records) => {
    for (const { type, attributeName, target } of records) {
      const oneElement = type === 'attributes' && attributeName === 'style' && target !== limiting
      if (!oneElement) stale = true
      else if (!limiting && target instanceof Element) restyled.add(target)
    }
    if (stale || restyled.size > 0) changed()
  })

  const look = (root: Element) => {
    stale = false
    restyled.clear()
    lookedAt = performance.now()
    if (limiting && root.contains(limiting) && restrictsTouch(limiting)) return
    limiting = restrictsTouch(root) ? root : null
    hasSlider = isDraggedSlider(root)
    if (limiting) return
    for (const element of root.getElementsByTagName('*')) {
      hasSlider ||= isDraggedSlider(element)
      if (!restrictsTouch(element)) continue
      limiting = element
      return
    }
  }
  const watch = (root: Element | null) => {
    observer.disconnect()
    if (nextLook !== null) clearTimeout(nextLook)
    nextLook = null
    restyled.clear()
    watched = root
    limiting = null
    hasSlider = false
    stale = false
    if (!root) return
    observer.observe(root, EVERY_CHANGE)
    look(root)
  }
  const lookWhenDue = (root: Element) => {
    const wait = lookedAt + LOOK_INTERVAL_MS - performance.now()
    if (wait <= 0) look(root)
    else nextLook ??= setTimeout(() => {
      nextLook = null
      changed()
    }, wait)
  }

  return {
    restricts(root, isRelayed) {
      if (root !== watched) watch(root)
      else if (root && stale) lookWhenDue(root)
      if (!limiting) for (const element of restyled) if (restrictsTouch(element)) limiting = element
      restyled.clear()
      return limiting !== null || (hasSlider && isRelayed)
    },
    doubt() {
      stale = true
      changed()
    },
  }
}
