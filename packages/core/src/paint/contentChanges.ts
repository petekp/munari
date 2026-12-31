// Content changes — which mutations of a rasterized source's content ask for a
// capture.
//
// The law: a mutation is followed when the content is live, or when the user
// just acted on it and this is the answer. Anything else is the content moving
// on its own, which the engine leaves as it was, and the picture is then behind
// the content. An attribute that cannot reach the picture is no change
// (unseenAttributes.ts). Munari's own swap of the content for its copy is no change.
//
// The fault, 2026-12-31: a lift puts the live node in the capture root in place
// of its copy, and the observer took that for the user's answer. Genie captured
// a window again during every flight (Safari 27.2, M5) (decisions.md #65).
//
// Ownership: this module owns the observer and knows whether the last picture
// misses a change. rasterizedSource.ts paces the captures it asks for.

import { captureWritesFilter } from './captureWrites'
import { createMovedMotion } from './movedMotion'
import { controlsUnchangedSince, withoutRestoredWrites } from './restoredWrites'
import type { SettledLook } from './settledLook'
import { withoutUnseenAttributes } from './unseenAttributes'

export interface ContentChanges {
  /** Whether `change` is an animation that a swap restarted. */
  isMovedStart(change: Event | MutationRecord): boolean
  /** Runs `swap`, and returns whether the last picture read still shows the content. See `DomTextureSource.swapContent`. */
  swap(swap: () => boolean): boolean
  /** A capture is reading the content now. */
  beginRead(): void
  /** That capture made no picture. */
  loseRead(): void
  disconnect(): void
}

export function watchContentChanges(
  element: HTMLElement,
  { look, isLive, isAnswering, leavesOut, request }: {
    readonly look: SettledLook
    readonly isLive: () => boolean
    /** Whether the user acted on the content just now. */
    readonly isAnswering: () => boolean
    /** Whether the picture leaves this element out. Only a canvas is asked about: a change to any other can still move what the picture shows. */
    readonly leavesOut?: (element: Element) => boolean
    readonly request: () => void
  },
): ContentChanges {
  const followsChanges = () => isLive() || isAnswering()
  const withoutCaptureWrites = captureWritesFilter(request)
  const movedMotion = createMovedMotion(element)
  let controlsUnchanged = controlsUnchangedSince(element)
  // A change nothing asked a capture for, made since the last read.
  let hasUnreadChange = false
  const answer = (all: readonly MutationRecord[]) => {
    const seen = withoutUnseenAttributes(withoutCaptureWrites(all, followsChanges()), element, controlsUnchanged)
    const records = withoutRestoredWrites(seen, controlsUnchanged)
    controlsUnchanged = controlsUnchangedSince(element)
    if (records.length === 0) return
    // A twin moving is the settled look's business, whichever route stamped it.
    if (records.every(look.isLookSwap)) {
      look.changed()
      return
    }
    if (followsChanges()) request()
    else hasUnreadChange = true
  }
  // A canvas drawn since the last picture leaves no record.
  const picturesCanvas = () => Array.from(element.querySelectorAll('canvas')).some((canvas) => !leavesOut?.(canvas))
  const observer = new MutationObserver(answer)
  observer.observe(element, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeOldValue: true,
    characterData: true,
    characterDataOldValue: true,
  })
  return {
    isMovedStart: movedMotion.isStart,
    // Records arrive a microtask late, so the ones made before the swap are
    // answered here and the swap's own are taken before they are delivered.
    swap: (swap) => {
      answer(observer.takeRecords())
      const looksSame = swap() && !picturesCanvas()
      if (!looksSame || isLive()) return false
      observer.takeRecords()
      controlsUnchanged = controlsUnchangedSince(element)
      movedMotion.hold()
      return !hasUnreadChange
    },
    beginRead: () => { hasUnreadChange = false },
    loseRead: () => { hasUnreadChange = true },
    disconnect: () => observer.disconnect(),
  }
}
