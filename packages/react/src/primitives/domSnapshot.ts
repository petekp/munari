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

/**
 * Strip what lets a copy name a live element. A copy has no ids of its own, so
 * a `for` or `form` it keeps can only point at the live page: a copy's label
 * labelled the live input again, and Postcard's input was announced as
 * "To To To" while its two page copies stood beside it (Chrome accessibility
 * tree, 2026-12-16). A `form` attribute would add the copy's control to the
 * live form. `for` and `form` are emptied rather than removed: an empty value
 * names no element (no id is empty), and `label[for]` rules still style the copy.
 */
export function detachCopy(target: Element): void {
  target.removeAttribute('id')
  for (const name of ['for', 'form']) if (target.hasAttribute(name)) target.setAttribute(name, '')
}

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

export const formOwnershipMessages = {
  'form-explicit-association': 'Explicit form associations remain native.',
  'form-owner-outside': 'Keep the form and its controls inside the same Surface.',
  'form-unowned-radio': 'Named radio groups without a containing form remain native.',
}

type FormOwnershipRefusal = keyof typeof formOwnershipMessages

export function unsupportedFormOwnership(root: Element, element: Element): FormOwnershipRefusal | null {
  if (element.hasAttribute('form')) return 'form-explicit-association'
  const form =
    element instanceof HTMLInputElement ||
    element instanceof HTMLButtonElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLFieldSetElement
      ? element.form
      : null
  if (form && !root.contains(form)) return 'form-owner-outside'
  if (element instanceof HTMLInputElement && element.type === 'radio' && element.name && !form) {
    return 'form-unowned-radio'
  }
  return null
}

export function snapshotSubtreeKind(root: Element): 'plain' | 'video' | 'opaque' | FormOwnershipRefusal {
  let hasVideo = false
  for (const element of [root, ...root.querySelectorAll('*')]) {
    if (
      ['iframe', 'object', 'embed', 'audio'].includes(element.localName) ||
      element.localName.includes('-') ||
      element.hasAttribute('is') ||
      Boolean(element.shadowRoot)
    ) {
      return 'opaque'
    }
    const formRefusal = unsupportedFormOwnership(root, element)
    if (formRefusal) return formRefusal
    if (element.localName === 'video') hasVideo = true
  }
  return hasVideo ? 'video' : 'plain'
}

/**
 * Clone `liveRoot` with live field values, pseudo-state twins, scroll offsets, and 2D canvas bitmaps.
 * The clone is inert: the live content beside it is the one that takes focus,
 * input and the accessibility tree (decisions.md #63).
 */
export function cloneVisualSnapshot(
  liveRoot: HTMLElement,
  replacements?: ReadonlyMap<Element, Element>,
): { readonly node: HTMLElement; readonly scrolls: ScrollOffsets } | null {
  const scrolls: ScrollOffsets = []
  if (replacements?.size) {
    const node = cloneWithReplacements(liveRoot, replacements, scrolls)
    if (!(node instanceof HTMLElement)) return null
    node.inert = true
    return { node, scrolls }
  }
  const copy = liveRoot.cloneNode(true)
  if (!(copy instanceof HTMLElement)) return null
  const originals = [liveRoot, ...liveRoot.querySelectorAll('*')]
  const copies = [copy, ...copy.querySelectorAll('*')]
  for (let i = 0; i < originals.length; i++) {
    const original = originals[i]
    const target = copies[i]
    if (!original || !target) break
    copyVisualState(original, target, scrolls)
  }
  copy.inert = true
  return { node: copy, scrolls }
}

function cloneWithReplacements(node: Node, replacements: ReadonlyMap<Element, Element>, scrolls: ScrollOffsets): Node {
  if (!(node instanceof Element)) return node.cloneNode(true)
  const replacement = replacements.get(node)
  if (replacement) return replacement
  const copy = node.cloneNode(node instanceof HTMLTemplateElement)
  if (!(copy instanceof Element)) return copy
  copyVisualState(node, copy, scrolls)
  for (const child of node.childNodes) copy.append(cloneWithReplacements(child, replacements, scrolls))
  return copy
}

function copyVisualState(original: Element, target: Element, scrolls: ScrollOffsets): void {
  detachCopy(target)
  copyPseudoTwins(original, target)
  copyFieldState(original, target, scrolls)
  if (original instanceof HTMLCanvasElement && target instanceof HTMLCanvasElement) {
    target.getContext('2d')?.drawImage(original, 0, 0)
  }
}
