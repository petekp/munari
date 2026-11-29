// DOM snapshot state helpers — field value/selection cloning, deferred scroll
// restoration, uncloneable subtree detection, and :hover/:active/:focus-visible
// twin mirroring.
//
// The law: cloned page snapshots and placeholders carry live DOM state that
// HTML attributes omit (input values, checked/indeterminate flags, scroll
// offsets, and active pointer/focus pseudo-classes) without importing React,
// Three, or pointer-relay machinery so `/gpu` stays free of Three peers.
//
// Ownership: `@petepetrash/munari/gpu` placeholders/snapshots, `elementCapture`,
// and Three.js `surfacePageSnapshot` all share this helper.

import { ACTIVE_ATTR, HOVER_ATTR, restoreScroll } from '@munari/core'
import type { ScrollOffsets } from './retainedMove'

/** Mirror live `:hover`/`:active`/`:focus-visible` pseudo-classes onto twin attrs. */
export function copyPseudoTwins(original: Element, target: Element): void {
  target.toggleAttribute(HOVER_ATTR, original.matches(':hover') || original.hasAttribute(HOVER_ATTR))
  target.toggleAttribute(ACTIVE_ATTR, original.matches(':active') || original.hasAttribute(ACTIVE_ATTR))
  target.toggleAttribute('data-focus-visible', original.matches(':focus-visible'))
}

/**
 * Copy field values, checked/indeterminate state, and selectedIndex across a
 * cloned node pair, queueing non-zero scroll offsets for post-attach restore.
 */
export function copyFieldState(source: Element, target: Element, scrolls: ScrollOffsets): void {
  if (source instanceof HTMLInputElement && target instanceof HTMLInputElement) {
    target.value = source.value
    target.checked = source.checked
    target.indeterminate = source.indeterminate
  } else if (source instanceof HTMLTextAreaElement && target instanceof HTMLTextAreaElement) {
    target.value = source.value
  } else if (source instanceof HTMLSelectElement && target instanceof HTMLSelectElement) {
    target.selectedIndex = source.selectedIndex
  }
  if (source.scrollTop || source.scrollLeft) scrolls.push([target, source.scrollTop, source.scrollLeft])
}

/**
 * Give an attached copy its original's scroll offsets. Chrome ignores
 * `scrollTop` on an element with no layout box (`retainedMove.ts`), and the
 * scroll events this causes are not the user's (`restoreScroll`).
 */
export function applyCopyScrolls(scrolls: ScrollOffsets): void {
  for (const [element, top, left] of scrolls) restoreScroll(element, top, left)
}

/** Whether `root` contains media/iframe/custom/shadow nodes that cannot be cloned safely for warm-up. */
export function hasUncloneableSubtree(root: HTMLElement): boolean {
  for (const element of [root, ...root.querySelectorAll('*')]) {
    if (
      ['iframe', 'video', 'audio', 'object', 'embed'].includes(element.localName) ||
      element.localName.includes('-') ||
      element.hasAttribute('is') ||
      Boolean(element.shadowRoot)
    ) {
      return true
    }
  }
  return false
}

/** Clone `liveRoot` with live field values, pseudo-state twins, scroll offsets, and 2D canvas bitmaps. */
export function cloneVisualSnapshot(
  liveRoot: HTMLElement,
): { readonly node: HTMLElement; readonly scrolls: ScrollOffsets } | null {
  const copy = liveRoot.cloneNode(true)
  if (!(copy instanceof HTMLElement)) return null
  const originals = [liveRoot, ...liveRoot.querySelectorAll('*')]
  const copies = [copy, ...copy.querySelectorAll('*')]
  const scrolls: ScrollOffsets = []
  for (let i = 0; i < originals.length; i++) {
    const original = originals[i]
    const target = copies[i]
    if (!original || !target) break
    target.removeAttribute('id')
    copyPseudoTwins(original, target)
    copyFieldState(original, target, scrolls)
    if (original instanceof HTMLCanvasElement && target instanceof HTMLCanvasElement) {
      target.getContext('2d')?.drawImage(original, 0, 0)
    }
  }
  return { node: copy, scrolls }
}
