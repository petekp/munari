// Surface mutations — what makes a WebGPU Surface paint its live content
// again: a DOM change under the live root that can reach the picture and is
// not a hover or active twin moving, or a control event.
//
// Ownership: this module reports changes; Surface.tsx and
// surfaceVideoSnapshot.ts decide what a repaint means.

import { captureWritesFilter, controlsUnchangedSince, withoutRestoredWrites, withoutUnseenAttributes } from '@munari/core'

/** Watch React/DOM mutations and live control/hover events inside `target`. */
export function observeSurfaceMutations(
  target: HTMLElement | null,
  shouldRepaint: () => boolean,
  repaint: () => void,
  onLiveInput?: () => void,
): (() => void) | undefined {
  const Observer = globalThis.MutationObserver
  if (!target || !Observer) return
  const withoutCaptureWrites = captureWritesFilter(repaint)
  let controlsUnchanged = controlsUnchangedSince(target)
  const observer = new Observer((all) => {
    const seen = withoutUnseenAttributes(withoutCaptureWrites(all, shouldRepaint()), target, controlsUnchanged)
    const records = withoutRestoredWrites(seen, controlsUnchanged)
    controlsUnchanged = controlsUnchangedSince(target)
    if (records.length === 0) return
    // Twin hover/active attributes (`decisions.md #39`) follow pointer routing, not React commits.
    const twinOnly = records.every(
      (r) => r.type === 'attributes' && (r.attributeName === 'data-hover' || r.attributeName === 'data-active'),
    )
    if (!twinOnly && shouldRepaint()) repaint()
  })
  observer.observe(target, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeOldValue: true,
    characterData: true,
    characterDataOldValue: true,
  })
  const onEvent = () => {
    if (!shouldRepaint()) return
    onLiveInput?.()
  }
  const events = ['input', 'change', 'pointerover', 'pointerout', 'focusin', 'focusout'] as const
  if (onLiveInput) {
    for (const ev of events) target.addEventListener(ev, onEvent, true)
  }
  return () => {
    observer.disconnect()
    if (onLiveInput) {
      for (const ev of events) target.removeEventListener(ev, onEvent, true)
    }
  }
}
