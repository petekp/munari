// Page copy changes — what makes a root Surface rebuild a copy of its live
// content: a DOM change under the live root, or an input, hover, focus or
// scroll event that changes how the copy reads without a record. A scroll is
// reported as one, because only the copy the page holds carries offsets; the
// hidden placeholder that keeps the slot while the scene holds the live node
// carries none. Attribute writes that a batch restores are
// no change while the controls keep the state they had at the previous batch
// (restoredWrites.ts in core): React 19 writes an input's name and
// type back each time it updates the input, and each such commit took a full
// snapshot of the live root that the copy's key then discarded.
// Surface.tsx owns the snapshot and its key; this module only reports changes.

import { controlsUnchangedSince, withoutRestoredWrites } from '@munari/core'

const CHANGE_EVENTS = ['input', 'change', 'pointerover', 'pointerout', 'focusin', 'focusout']

export function watchPageCopyChanges(liveRoot: HTMLElement, changed: (scrolled?: boolean) => void): () => void {
  let controlsUnchanged = controlsUnchangedSince(liveRoot)
  const observer = new MutationObserver((records) => {
    const changes = withoutRestoredWrites(records, controlsUnchanged)
    controlsUnchanged = controlsUnchangedSince(liveRoot)
    if (changes.length > 0) changed()
  })
  const subscriptions = new AbortController()
  observer.observe(liveRoot, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true })
  const content = () => changed()
  for (const event of CHANGE_EVENTS) liveRoot.addEventListener(event, content, { capture: true, signal: subscriptions.signal })
  liveRoot.addEventListener('scroll', () => changed(true), { capture: true, signal: subscriptions.signal })
  return () => {
    observer.disconnect()
    subscriptions.abort()
  }
}
