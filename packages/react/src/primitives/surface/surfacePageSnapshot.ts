// Page snapshot — the copy a Surface keeps on the page, and the test for when
// the live node must stand in for it.
//
// The law: while a Surface stays on the page, its capture root holds a
// structural clone carrying form values, checked/indeterminate state, scroll
// offsets, canvas bitmaps, and hover/active/focus-visible attribute twins.
// Only active browser focus or a non-collapsed text selection inside the
// subtree requires borrowing the live node ahead of the crossing (decisions.md
// #63).
//
// The fault, 2026-09-13: preparation stood the capture host over a page copy
// it assumed was showing, guarded by `holder.hidden`, which CSS never
// touches, so a docked window flashed at its desk position. Preparation now
// borrows the live node only when focus or a selection needs it.
//
// Ownership: this module builds copies and answers eligibility. Surface.tsx
// decides when to borrow the live node.

import { matchMotion, seedActiveFromPage, seedHoverFromPage } from '@munari/core'
import { applyCopyScrolls, copyFieldState, copyPseudoTwins, detachCopy, unsupportedFormOwnership } from '../domSnapshot'
import type { SurfaceRefusalCode } from './surfaceStatus'
import { moveRetained, type ScrollOffsets } from '../retainedMove'

export interface PageSnapshot {
  readonly node: HTMLElement
  readonly key: string
  /** `key` without the scroll offsets, which the hidden placeholder does not carry. */
  readonly keyWithoutScroll: string
  readonly scrolls: ScrollOffsets
}

export interface PlaceholderCopy {
  readonly node: HTMLElement
  /** The snapshot's `keyWithoutScroll`. */
  readonly key: string
}

export function unsupportedSnapshot(root: HTMLElement): SurfaceRefusalCode | null {
  for (const element of [root, ...root.querySelectorAll('*')]) {
    if (
      ['iframe', 'video', 'audio', 'object', 'embed'].includes(element.localName) ||
      element.localName.includes('-') ||
      element.hasAttribute('is') ||
      element.shadowRoot
    ) {
      return element.localName === 'video' ? 'video-unsupported' : 'unsupported-content'
    }
    if (element.getAttributeNames().some((name) => name.startsWith('on') && name in Object.getPrototypeOf(element))) {
      return 'inline-event-handler'
    }
    const formRefusal = unsupportedFormOwnership(root, element)
    if (formRefusal) return formRefusal
  }
  return null
}

/**
 * A copy of the live content, and a key naming everything in that copy.
 *
 * Measured 2026-09-11 over one card drag on a nine-card board: 40 of 41 rebuilt
 * copies were byte-for-byte the copy already in place; comparing the key first
 * drops redundant captures from 65 to 40 (~140 ms to ~115 ms). Call
 * `matchMotion` after inserting the copy so CSS animations keep the live pose
 * (decisions.md #66).
 */
export function snapshotPageContent(
  root: HTMLElement,
  unsupported: SurfaceRefusalCode | null = unsupportedSnapshot(root),
): PageSnapshot {
  if (unsupported) return { node: document.createElement('div'), key: '', keyWithoutScroll: '', scrolls: [] }
  // SAFETY: cloning an HTMLElement preserves its element type.
  const copy = root.cloneNode(true) as HTMLElement
  copy.dataset.munariSnapshot = ''
  const originals = [root, ...root.querySelectorAll('*')]
  const copies = [copy, ...copy.querySelectorAll('*')]
  const state: string[] = []
  const offsets: string[] = []
  const scrolls: ScrollOffsets = []
  originals.forEach((original, index) => {
    const target = copies[index]
    if (!target) return
    detachCopy(target)
    target.removeAttribute('data-api-live')
    copyPseudoTwins(original, target)
    copyFieldState(original, target, scrolls)
    if (original instanceof HTMLInputElement) {
      state.push(`${index}v${original.value}|${original.checked}|${original.indeterminate}`)
    } else if (original instanceof HTMLTextAreaElement) {
      state.push(`${index}v${original.value}`)
    } else if (original instanceof HTMLSelectElement) {
      state.push(`${index}s${original.selectedIndex}`)
    } else if (original instanceof HTMLCanvasElement && target instanceof HTMLCanvasElement) {
      target.getContext('2d')?.drawImage(original, 0, 0)
    }
    if (original.scrollTop || original.scrollLeft) {
      offsets.push(`${index}o${original.scrollTop},${original.scrollLeft}`)
    }
  })
  const keyWithoutScroll = `${copy.outerHTML}\u0000${state.join('\u0000')}`
  return { node: copy, key: `${keyWithoutScroll}\u0000${offsets.join('\u0000')}`, keyWithoutScroll, scrolls }
}

/** Installs a snapshot as the copy the capture root holds while the page holds the live node. */
export function installHeldCopy(liveRoot: HTMLElement, captureRoot: HTMLElement, held: PageSnapshot): void {
  captureRoot.replaceChildren(held.node)
  applyCopyScrolls(held.scrolls)
  matchMotion(liveRoot, held.node)
}

/**
 * The hidden copy that holds the page slot's layout while the live node is in
 * the capture root. It is rebuilt on every change to the live content,
 * whichever side holds it: rebuilt only while the page held, a form that grew
 * in the scene landed taller than its slot and moved the line below it
 * (2026-12-05, handoff-fidelity fixture/root resize, 3,160 px at DPR 1).
 * It carries no scroll offsets, so a scroll does not rebuild it, and a
 * rebuild that matches the installed copy is dropped before it reaches the
 * page. Before both, Cutaway's spec sheet cloned and swapped it three times
 * per scroll event: for the scroll, for the demo's own depth writes, and for
 * its useSurfaceRefresh() (2026-12-16 production profile, about 36-42% of
 * scroll main-thread time with the layout read each swap causes).
 */
export function placeholderCopy(liveRoot: HTMLElement, unsupported?: SurfaceRefusalCode | null): PlaceholderCopy {
  const { node: copy, keyWithoutScroll } = snapshotPageContent(liveRoot, unsupported)
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  copy.style.visibility = 'hidden'
  // The live node in the capture root counts for the page; this copy must
  // not count again (copyCounterBalance.ts).
  copy.style.contain = 'style'
  return { node: copy, key: keyWithoutScroll }
}

/**
 * A kept placeholder's animations were matched when it was installed; a
 * forced rebuild matches them again, for motion the key cannot see, such as
 * a seek on the live node.
 */
export function rebuildPlaceholder(
  liveRoot: HTMLElement,
  installed: PlaceholderCopy,
  unsupported: SurfaceRefusalCode | null,
  force: boolean,
): PlaceholderCopy {
  const copy = placeholderCopy(liveRoot, unsupported)
  if (copy.key === installed.key) {
    if (force) matchMotion(liveRoot, installed.node)
    return installed
  }
  installed.node.replaceWith(copy.node)
  matchMotion(liveRoot, copy.node)
  return copy
}

export function prepareLiveCapture(
  liveRoot: HTMLElement,
  holder: HTMLElement,
  captureRoot: HTMLElement,
): PlaceholderCopy {
  const copy = placeholderCopy(liveRoot)
  holder.append(copy.node)
  matchMotion(liveRoot, copy.node)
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
