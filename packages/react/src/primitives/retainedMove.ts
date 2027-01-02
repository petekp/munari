// Retained move — relocating live content without losing what the browser
// was holding for it.
//
// `Element.moveBefore` relocates a node without removing it first, so focus,
// the subtree's scroll offsets, iframes, media and running animations survive the trip.
// Safari has not shipped it, and there a plain `insertBefore` is a remove and
// an insert. Measured 2026-09-11 across Chromium, Firefox and WebKit, an
// insert-based reparent loses exactly four things: focus, every scroll offset
// in the subtree, an iframe's document, and the progress of a running CSS
// animation. Input values, canvas pixels, `<details>` state and listeners all
// survive either way.
//
// A move also collapses the document selection whenever an end of it sits in
// the moved subtree, and `moveBefore` is no exception. Measured 2026-12-04 in
// Chrome, in both entries, both handoff directions and both capture engines:
// a backward selection of 43 characters inside a Surface arrived as a caret
// at offset 0 of the Surface's root. The selection is held and put back on
// both paths, direction included, when both of its ends sit inside the
// moved node.
//
// Three of the four insert losses are put back here. The fourth never
// arrives: content holding an iframe, video or audio is refused before a
// Surface will hand it off at all (`unsupportedSnapshot`), which leaves a
// running CSS animation as the one thing a browser without `moveBefore` cannot keep — and a
// compositor-only animation is already a still frame under snapDOM
// (platform.md #22), so what loses motion here had already lost it.
//
// Without this, a Surface simply refused to enter WebGL wherever `moveBefore`
// was missing, which cost Safari every scene rather than one property of one.
//
// Ownership: this module owns the relocation and the state carried across it.
// Callers own what moves where.

/**
 * Whether this browser can relocate a node without taking it out of the tree.
 *
 * Read per call and through `globalThis`, not once at module scope: this
 * module is imported on a server, where naming `Element` is a ReferenceError.
 */
const movesInPlace = () => 'Element' in globalThis && 'moveBefore' in Element.prototype

/** Each element that must scroll, with the offsets to put back on it. */
export type ScrollOffsets = (readonly [Element, number, number])[]

/** Every non-zero scroll offset in `root`'s subtree, `root` included. */
export function readScrollOffsets(root: Element): ScrollOffsets {
  const scrolls: ScrollOffsets = []
  for (const element of [root, ...root.querySelectorAll('*')])
    if (element.scrollTop !== 0 || element.scrollLeft !== 0)
      scrolls.push([element, element.scrollTop, element.scrollLeft] as const)
  return scrolls
}

/**
 * Put offsets back once the elements are attached and laid out. Chrome
 * ignores `scrollTop` on an element with no layout box, and the element keeps
 * 0 after it is attached (measured 2026-10-10, Chrome 155).
 */
export function applyScrollOffsets(scrolls: ScrollOffsets): void {
  for (const [element, top, left] of scrolls) {
    element.scrollTop = top
    element.scrollLeft = left
  }
}

interface HeldState {
  readonly active: HTMLElement | null
  readonly selection: { start: number; end: number; direction: 'forward' | 'backward' | 'none' } | null
  readonly documentSelection: HeldDocumentSelection | null
  readonly scrolls: ScrollOffsets
}

/** The document selection's ends, anchor first, so the tuple keeps its direction. */
type HeldDocumentSelection = readonly [anchor: Node, anchorOffset: number, focus: Node, focusOffset: number]

/**
 * Held only when both ends sit inside `root`, because a selection reaching
 * outside it cannot be put back as it was. A focused text control keeps its
 * own selection, which `setSelectionRange` restores.
 */
function holdDocumentSelection(root: HTMLElement): HeldDocumentSelection | null {
  const document = root.ownerDocument
  const selection = document.getSelection()
  const anchor = selection?.anchorNode
  const focus = selection?.focusNode
  const textControl = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement
  return selection && anchor && focus && !textControl && root.contains(anchor) && root.contains(focus)
    ? [anchor, selection.anchorOffset, focus, selection.focusOffset]
    : null
}

function restoreDocumentSelection(held: HeldDocumentSelection | null): void {
  if (held && (!held[0].isConnected || !held[2].isConnected)) return
  try {
    if (held) held[0].ownerDocument?.getSelection()?.setBaseAndExtent(...held)
  } catch {
    // A synchronous focusout handler may have shortened a text node after offsets were read.
  }
}

function hold(root: HTMLElement): HeldState {
  const focused = root.ownerDocument.activeElement
  const active = focused instanceof HTMLElement && root.contains(focused) ? focused : null
  let selection: HeldState['selection'] = null
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    // Null on an input whose type has no text cursor — `checkbox`, `color`,
    // `range`. Reading it is safe on all of them; `setSelectionRange` is not,
    // so the null is what keeps the restore off those types.
    const start = active.selectionStart
    const end = active.selectionEnd
    if (start !== null && end !== null)
      selection = { start, end, direction: active.selectionDirection ?? 'none' }
  }
  return { active, selection, documentSelection: holdDocumentSelection(root), scrolls: readScrollOffsets(root) }
}

function restore(held: HeldState): void {
  applyScrollOffsets(held.scrolls)
  const { active, selection } = held
  // `preventScroll`, or focusing scrolls every new ancestor to bring the
  // element into view and undoes the offsets just put back. Focus goes back
  // before the document selection, because focusing an editable element
  // places its caret.
  active?.focus({ preventScroll: true })
  if (selection && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement))
    active.setSelectionRange(selection.start, selection.end, selection.direction)
  restoreDocumentSelection(held.documentSelection)
}

function destinationScrollOffsets(parent: Element): ScrollOffsets {
  const offsets: ScrollOffsets = []
  let element: Element | null = parent
  while (element) {
    offsets.push([element, element.scrollTop, element.scrollLeft])
    const ancestor: Element | null = element.assignedSlot ?? element.parentElement
    if (ancestor) {
      element = ancestor
    } else {
      const root = element.getRootNode()
      element = root instanceof ShadowRoot ? root.host : null
    }
  }
  return offsets
}

/** State read before DOM writes so `moveBefore` runs without forcing interleaved layout recalcs. */
export interface PreparedMove {
  readonly documentSelection: HeldDocumentSelection | null
}

/** Reads selection state for `moveBefore`, or null when the fallback insert path applies. */
export function prepareMoveRetained(node: HTMLElement, parent: HTMLElement): PreparedMove | null {
  if (!(movesInPlace() && node.isConnected && parent.isConnected)) return null
  return { documentSelection: holdDocumentSelection(node) }
}

/** Executes a prepared `moveBefore` (or falls back to `insertRetained` when `prepared` is null). */
export function applyMoveRetained(
  node: HTMLElement,
  parent: HTMLElement,
  prepared: PreparedMove | null,
  before: ChildNode | null = null,
): void {
  if (prepared) {
    // If React detached either node between prepare and apply, do not fall through and re-insert it.
    if (!node.isConnected || !parent.isConnected) return
    // Read destination scroll right before moveBefore so earlier batch writes are never rewound (decision #86).
    const offsets = node.matches(':focus-within') ? destinationScrollOffsets(parent) : []
    parent.moveBefore(node, before)
    restoreDocumentSelection(prepared.documentSelection)
    for (const [element, top, left] of offsets) {
      const scrolledDuringMove = element.scrollTop !== top || element.scrollLeft !== left
      if (scrolledDuringMove) element.scrollTo({ top, left, behavior: 'instant' })
    }
    return
  }
  insertRetained(node, parent, before)
}

/**
 * Move `node` to `parent`, keeping the state the move would otherwise drop.
 */
export function moveRetained(
  node: HTMLElement,
  parent: HTMLElement,
  before: ChildNode | null = null,
): void {
  applyMoveRetained(node, parent, prepareMoveRetained(node, parent), before)
}

/**
 * Move `node` to `parent` by removing and inserting it, even where
 * `moveBefore` exists, keeping focus, selection and scroll as the fallback
 * of `moveRetained` does. For a node that `moveBefore` must not move
 * (platform.md #35).
 */
export function insertRetained(
  node: HTMLElement,
  parent: HTMLElement,
  before: ChildNode | null = null,
): void {
  const held = hold(node)
  parent.insertBefore(node, before)
  restore(held)
}
