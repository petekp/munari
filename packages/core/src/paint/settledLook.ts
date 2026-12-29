// Settled look — which hovered and pressed elements a rasterized picture shows,
// and when a change of them is worth a new one.
//
// The law: a hover, or a finger's press, is captured once it has held for
// `HOVER_SETTLE_MS`, and only when the last picture shows something else. Nothing
// is captured while a finger that slid is still down: a swipe that slides within
// that time leaves no picture of its press, and any other change waits for its
// end. A mouse press is captured at once, by the source.
//
// The fault: a finger's press was captured at once. A swipe over a 28-row list
// took two to five pictures of the whole list, and each stopped the page for 16
// to 35 ms (headless WebKit 27.2 at 3x, M5, 2026-12-29).
//
// Ownership: this file reads the twins and decides. rasterizedSource.ts takes
// the pictures, and capturePacing.ts owns the wait.

import { isFingerSwiping } from '../pointer/pressCount'
import { ACTIVE_ATTR, HOVER_ATTR } from '../pointer/twins'
import type { CaptureClock } from './captureClock'
import { HOVER_SETTLE_MS } from './capturePacing'

export interface SettledLook {
  /** Remembers what the picture being taken shows. */
  recordRaster(): void
  /** Waits out a pointer event or a pressed-look change from a finger. False when the source should capture it now. */
  settles(change: Event | MutationRecord): boolean
  /** Whether this mutation only moves a look that settles. */
  isLookSwap(record: MutationRecord): boolean
  /** Starts the wait again. */
  changed(): void
}

const sameElements = (a: readonly Element[], b: readonly Element[]) =>
  a.length === b.length && a.every((el, i) => el === b[i])

export function createSettledLook(element: HTMLElement, clock: CaptureClock, capture: () => void, signal: AbortSignal): SettledLook {
  /** Every element that carries `attr`, in document order. */
  const withAttr = (attr: string): readonly Element[] => {
    const under = Array.from(element.querySelectorAll(`[${attr}]`))
    return element.hasAttribute(attr) ? [element, ...under] : under
  }
  const read = () => ({ hovered: withAttr(HOVER_ATTR), pressed: withAttr(ACTIVE_ATTR) })
  let rastered: ReturnType<typeof read> = { hovered: [], pressed: [] }
  let cancelWait: (() => void) | null = null
  let isFingerPress = false

  // Started again on every change, so only the look the pointer settles on is
  // captured. A swipe that lifts clears the pressed look, which starts it again.
  const changed = () => {
    if (signal.aborted) return
    cancelWait?.()
    cancelWait = clock.wait(() => {
      cancelWait = null
      if (isFingerSwiping()) return changed()
      const look = read()
      const isInPicture = sameElements(look.hovered, rastered.hovered) && sameElements(look.pressed, rastered.pressed)
      if (!isInPicture) capture()
    }, HOVER_SETTLE_MS)
  }
  for (const event of ['pointerover', 'pointerout'] as const) {
    element.addEventListener(event, changed, { capture: true, signal })
  }
  signal.addEventListener('abort', () => cancelWait?.())

  return {
    changed,
    recordRaster() {
      rastered = read()
    },
    settles(change) {
      if (change.type === 'pointerdown') isFingerPress = change instanceof PointerEvent && change.pointerType === 'touch'
      const isPress = change.type === 'pointerdown' || change.type === 'pointerup' || change instanceof MutationRecord
      if (!isPress || !isFingerPress) return false
      changed()
      return true
    },
    isLookSwap: (record) =>
      record.type === 'attributes' &&
      (record.attributeName === HOVER_ATTR || (isFingerPress && record.attributeName === ACTIVE_ATTR)),
  }
}
