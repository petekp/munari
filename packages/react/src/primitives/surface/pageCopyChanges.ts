// Page copy changes — what makes a root Surface update a copy of its live
// content: a DOM change under the live root, or an input, hover, focus or
// scroll event that changes how the copy reads without a record. The records
// are handed over, so an update writes only what they name (pageCopy.ts). A
// scroll is reported as one, because only the copy the page holds carries
// offsets; the hidden placeholder that keeps the slot while the scene holds
// the live node carries none. Attribute writes that a batch restores are
// no change while the controls keep the state they had at the previous batch
// (restoredWrites.ts in core): React 19 writes an input's name and
// type back each time it updates the input, and each such commit would update
// the copy for nothing.
// usePageCopySync.ts owns what a change does; this module only reports changes.

import { controlsUnchangedSince, withoutRestoredWrites } from '@munari/core'

const CHANGE_EVENTS = ['input', 'change', 'pointerover', 'pointerout', 'focusin', 'focusout']

export interface PageCopyChanges {
  /** The DOM changes since the last call, including those the browser has yet to report. */
  take(): readonly MutationRecord[]
  /** Whether `take` would return any. The browser no longer reports the ones it counts, so the caller must take them. */
  pending(): boolean
  stop(): void
}

/** Calls `changed` after each change; `scrolled` is the element that scrolled, when that is what happened. */
export function watchPageCopyChanges(liveRoot: HTMLElement, changed: (scrolled?: Element) => void): PageCopyChanges {
  let controlsUnchanged = controlsUnchangedSince(liveRoot)
  let unread: readonly MutationRecord[] = []
  const read = (records: readonly MutationRecord[]) => {
    if (records.length === 0) return
    unread = unread.concat(withoutRestoredWrites(records, controlsUnchanged))
    controlsUnchanged = controlsUnchangedSince(liveRoot)
  }
  const observer = new MutationObserver((records) => {
    read(records)
    if (unread.length > 0) changed()
  })
  const subscriptions = new AbortController()
  observer.observe(liveRoot, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true })
  const content = () => changed()
  for (const event of CHANGE_EVENTS) liveRoot.addEventListener(event, content, { capture: true, signal: subscriptions.signal })
  liveRoot.addEventListener('scroll', ({ target }) => { if (target instanceof Element) changed(target) }, { capture: true, signal: subscriptions.signal })
  return {
    take() {
      read(observer.takeRecords())
      const taken = unread
      unread = []
      return taken
    },
    pending() {
      read(observer.takeRecords())
      return unread.length > 0
    },
    stop() {
      observer.disconnect()
      subscriptions.abort()
    },
  }
}
