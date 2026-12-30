// Page snapshot — which of a Surface's live node and its copy is in the
// capture root, and the test for when the live node must be.
//
// The law: while a Surface stays on the page, its capture root holds a copy
// carrying form values, checked/indeterminate state, scroll offsets, canvas
// bitmaps, and hover/active/focus-visible attribute twins (pageCopy.ts).
// Only active browser focus or a non-collapsed text selection inside the
// subtree requires borrowing the live node ahead of the crossing (decisions.md
// #63).
//
// The fault, 2026-09-13: preparation stood the capture host over a page copy
// it assumed was showing, guarded by `holder.hidden`, which CSS never
// touches, so a docked window flashed at its desk position. Preparation now
// borrows the live node only when focus or a selection needs it.
//
// Ownership: this module swaps the two and answers eligibility. pageCopy.ts
// makes the copy and updates it. Surface.tsx decides when to borrow the live
// node.

import { seedActiveFromPage, seedHoverFromPage } from '@munari/core'
import { snapshotSubtreeKind } from '../domSnapshot'
import { moveRetained } from '../retainedMove'
import { installPageCopy, type PageCopy } from './pageCopy'
import type { SurfaceRefusalCode } from './surfaceStatus'

/** The content check both bindings share (`snapshotSubtreeKind`); this binding draws no video. */
export function unsupportedSnapshot(root: HTMLElement, cloned?: ReadonlySet<Element>): SurfaceRefusalCode | null {
  const kind = snapshotSubtreeKind(root, cloned)
  if (kind === 'plain') return null
  if (kind === 'video') return 'video-unsupported'
  if (kind === 'opaque') return 'unsupported-content'
  return kind
}

/**
 * Puts a copy of the live content in the capture root while the page holds the
 * live node. Content no copy can hold leaves it empty, and returns null.
 */
export function holdPageCopy(
  liveRoot: HTMLElement,
  captureRoot: HTMLElement,
  unsupported: SurfaceRefusalCode | null = unsupportedSnapshot(liveRoot),
): PageCopy | null {
  if (!unsupported) return installPageCopy(liveRoot, 'capture', captureRoot)
  captureRoot.replaceChildren(document.createElement('div'))
  return null
}

/**
 * Moves the live node into the capture root and leaves a hidden copy of it in
 * the page slot, to hold the slot's layout. The copy follows every change to
 * the content (usePageCopySync.ts): kept as it was at the lift, a form that
 * grew in the scene landed taller than its slot and moved the line below it
 * (2026-12-05, handoff-fidelity fixture/root resize, 3,160 px at DPR 1).
 */
export function prepareLiveCapture(
  liveRoot: HTMLElement,
  holder: HTMLElement,
  captureRoot: HTMLElement,
): PageCopy | null {
  const copy = unsupportedSnapshot(liveRoot) ? null : installPageCopy(liveRoot, 'placeholder', holder)
  for (const node of [...captureRoot.children]) if (node !== liveRoot) node.remove()
  seedHoverFromPage(liveRoot)
  seedActiveFromPage(liveRoot)
  moveRetained(liveRoot, captureRoot)
  return copy
}

/**
 * Does this content have something the page-side copy cannot carry? A
 * snapshot reproduces markup, field values, checked state, scroll offsets and
 * the hover/active/focus-visible twins. A blinking caret and a selection
 * highlight belong to the node that owns them, and a clone has neither. The
 * live node is worth borrowing exactly when one of those is present.
 */
export function sourceNeedsLiveNode(root: HTMLElement): boolean {
  const doc = root.ownerDocument
  if (root.contains(doc.activeElement)) return true
  const selection = doc.getSelection()
  return Boolean(selection && !selection.isCollapsed && selection.containsNode(root, true))
}

/** Which way the live root has to move to sit where `captured` says, if at all. */
export function liveRootRelocation(liveRoot: HTMLElement, holder: HTMLElement, captureRoot: HTMLElement, captured: boolean): 'entering' | 'leaving' | null {
  if (captured) return liveRoot.parentElement !== captureRoot && captureRoot.isConnected ? 'entering' : null
  return liveRoot.parentElement !== holder ? 'leaving' : null
}
