// Page copy changes — what makes a root Surface rebuild the copy of its live
// content that the page shows while the scene holds it: a DOM change under
// the live root, or an input, hover, focus or scroll event that changes how
// the copy reads without a record. Attribute writes that a batch restores are
// no change while the controls keep the state they had at the previous batch
// (restoredWrites.ts in core): React 19 writes an input's name and
// type back each time it updates the input, and each such commit took a full
// snapshot of the live root that the copy's key then discarded.
// Surface.tsx owns the snapshot and its key; this module only reports changes.

import { controlsUnchangedSince, withoutRestoredWrites } from '@munari/core'

const CHANGE_EVENTS = ['input', 'change', 'pointerover', 'pointerout', 'focusin', 'focusout', 'scroll']

export function watchPageCopyChanges(liveRoot: HTMLElement, changed: () => void): () => void {
  let controlsUnchanged = controlsUnchangedSince(liveRoot)
  const observer = new MutationObserver((records) => {
    const changes = withoutRestoredWrites(records, controlsUnchanged)
    controlsUnchanged = controlsUnchangedSince(liveRoot)
    if (changes.length > 0) changed()
  })
  const subscriptions = new AbortController()
  observer.observe(liveRoot, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true })
  for (const event of CHANGE_EVENTS) liveRoot.addEventListener(event, changed, { capture: true, signal: subscriptions.signal })
  return () => {
    observer.disconnect()
    subscriptions.abort()
  }
}
