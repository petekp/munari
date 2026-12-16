// Visual copies — an inert clone of live content that paints like it and
// cannot act on the live page.
//
// The law: every copy carries the live state HTML attributes omit (field
// values, checked and selected state, scroll offsets, 2D canvas bitmaps and
// :hover/:active/:focus-visible twins), and sheds what would let it act on the
// live page: ids and the `for`/`form` references they name, inline event
// handlers, autofocus, and names that join a live group, a form submission
// or a document named property. One per-element check, `copyKindOf`, decides
// which content a copy can hold, for both bindings.
//
// The fault, 2026-12-16: the root entry and `/gpu` refused different content.
// The root entry refused inline handlers its own copy never stripped, while
// the `/gpu` copy kept them, so a copied `<img onload>` ran its handler again.
//
// Ownership: this module owns what a copy keeps and sheds. Each binding owns
// where its copies go: `surfacePageSnapshot` (root), `surfaceDomHold` and
// `surfaceVideoSnapshot` (`/gpu`), `elementCopy` (computed-style copies).
// Nothing here imports React or Three.

import { ACTIVE_ATTR, HOVER_ATTR, matchMotionPairs, restoreScroll } from '@munari/core'
import { implicitScopeRules } from './copyStyleRules'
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
  target.removeAttribute('autofocus')
  for (const name of ['for', 'form']) if (target.hasAttribute(name)) target.setAttribute(name, '')
  // An inert picture must not identify itself as another live Surface.
  target.removeAttribute('data-api-live')
  for (const name of target.getAttributeNames()) if (isInlineHandler(target, name)) target.removeAttribute(name)
  if (nameReachesPage(target)) target.setAttribute('name', '')
  disarmDocumentElement(target)
}

/**
 * A copied `base` earlier in the document resolves every URL and link target
 * against it, a copied `meta` can reload the page or change its referrer
 * policy, a copied `link` fetches again and applies its stylesheet again, and
 * a script that had not run when copied runs once the copy is inserted (HTML
 * keeps a clone's "already started" flag only once set).
 */
function disarmDocumentElement(target: Element): void {
  if (target.localName === 'link') {
    for (const name of ['rel', 'href', 'imagesrcset']) target.removeAttribute(name)
  } else if (target.localName === 'base') {
    target.removeAttribute('href')
    target.removeAttribute('target')
  } else if (target.localName === 'meta') {
    target.removeAttribute('http-equiv')
    target.removeAttribute('name')
  } else if (target.localName === 'script') {
    // An SVG script loads from `href` or `xlink:href`.
    target.removeAttribute('src')
    target.removeAttribute('href')
    target.removeAttributeNS('http://www.w3.org/1999/xlink', 'href')
    target.textContent = ''
  }
}

export function isInlineHandler(element: Element, name: string): boolean {
  // The prototype's: a form's control can take a handler's name.
  return name.startsWith('on') && (name in Object.getPrototypeOf(element) || HANDLERS_WITHOUT_PROPERTY.has(name) || (element instanceof SVGElement && SVG_ONLY_HANDLERS.has(name)))
}

// Handler attributes Chrome compiles with no IDL property behind them.
const HANDLERS_WITHOUT_PROPERTY = new Set(['onfocusin', 'onfocusout'])
// The same in SVG alone: animation events, and the outermost `svg`'s document events.
const SVG_ONLY_HANDLERS = new Set(['onbegin', 'onend', 'onrepeat', 'onunload', 'onzoom'])

/**
 * A copy's radio joins the live group of the same name and unchecks the live
 * one when inserted; an open `details` copy closes or closes the live one in
 * an exclusive accordion; a control inside a live form submits its name and
 * value with it; an `a` name earlier in the document takes the live one's
 * fragment link, and a `map` name its `usemap` images; and a `form`, `img`,
 * `iframe`, `embed` or `object` name adds a document named property beside
 * the live element's (HTML, "named access on the Document object"). An empty
 * name joins nothing.
 */
function nameReachesPage(element: Element): boolean {
  return element.hasAttribute('name') && NAMES_THAT_REACH_THE_PAGE.has(element.localName)
}

const NAMES_THAT_REACH_THE_PAGE = new Set(['a', 'map', 'button', 'details', 'embed', 'fieldset', 'form', 'iframe', 'img', 'input', 'object', 'output', 'select', 'textarea'])

/** Mirror live `:hover`/`:active`/`:focus-visible` pseudo-classes onto twin attrs. */
export function copyPseudoTwins(original: Element, target: Element): void {
  target.toggleAttribute(HOVER_ATTR, original.matches(':hover') || original.hasAttribute(HOVER_ATTR))
  target.toggleAttribute(ACTIVE_ATTR, original.matches(':active') || original.hasAttribute(ACTIVE_ATTR))
  target.toggleAttribute('data-focus-visible', original.matches(':focus-visible'))
}

/**
 * Copy field values, checked/indeterminate state and selections across a
 * cloned node pair, queueing non-zero scroll offsets for post-attach restore.
 */
export function copyFieldState(source: Element, target: Element, scrolls: ScrollOffsets): void {
  if (source instanceof HTMLInputElement && target instanceof HTMLInputElement) {
    // A file input's value can only be cleared: setting a chosen file's name throws.
    if (source.type !== 'file') target.value = source.value
    target.checked = source.checked
    target.indeterminate = source.indeterminate
  } else if (source instanceof HTMLTextAreaElement && target instanceof HTMLTextAreaElement) {
    target.value = source.value
  } else if (source instanceof HTMLOptionElement && target instanceof HTMLOptionElement) {
    // Per option, so a copy that leaves options out keeps the right one. Only
    // a change is written: deselecting a single select's selected option
    // selects its first again.
    if (target.selected !== source.selected) target.selected = source.selected
  } else if (source instanceof HTMLSelectElement && target instanceof HTMLSelectElement && source.selectedIndex < 0) {
    target.selectedIndex = -1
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

/**
 * What one element asks of a copy. A clone of an `iframe`, `object` or `embed`
 * loads its document again, a custom element runs its constructor and
 * connected callback again, `audio` plays again (inert does not mute it), and
 * a shadow tree is not cloned at all: the copy cannot hold these. A `video`
 * needs a picture of its current frame in its place.
 */
type CopyKind = 'opaque' | 'video' | null

function copyKindOf(element: Element): CopyKind {
  // Made in another window, such as a frame: this window's checks cannot read it.
  if (!(element instanceof Element)) return 'opaque'
  if (OPAQUE_ELEMENTS.has(element.localName) || isComponent(element)) return 'opaque'
  return element.localName === 'video' ? 'video' : null
}

/** A custom element, by tag name, `is` or constructor, or an element with an open shadow tree. */
export function isComponent(element: Element): boolean {
  // A form cannot host a shadow tree, and its `shadowRoot` can be a control of that name.
  return element.localName.includes('-') || element.hasAttribute('is') || isCustomizedBuiltIn(element) || (element.localName !== 'form' && Boolean(element.shadowRoot))
}

// A `body` or `frameset` sets its window's event handlers from its own
// attributes, so stripping a copy's handler clears the live window's.
const OPAQUE_ELEMENTS = new Set(['iframe', 'object', 'embed', 'audio', 'body', 'frameset'])

/** A customized built-in made with `createElement(name, { is })` carries no `is` attribute. */
function isCustomizedBuiltIn(element: Element): boolean {
  // The prototype's: a form's `constructor` can be a control named "constructor".
  // SAFETY: getName takes any constructor and returns null for one that defines no custom element.
  return customElements.getName?.(Object.getPrototypeOf(element).constructor as CustomElementConstructor) != null
}

/** Which content a Surface can copy, for both bindings: the root entry draws no video. */
export function snapshotSubtreeKind(root: Element): 'plain' | 'video' | 'opaque' | FormOwnershipRefusal {
  let hasVideo = false
  for (const element of [root, ...root.querySelectorAll('*')]) {
    const kind = copyKindOf(element)
    if (kind === 'opaque') return 'opaque'
    const formRefusal = unsupportedFormOwnership(root, element)
    if (formRefusal) return formRefusal
    if (kind === 'video') hasVideo = true
  }
  return hasVideo ? 'video' : 'plain'
}

export interface VisualCopyOptions {
  /**
   * Called once for each element below the root, in document order, skipping
   * the subtrees it replaces. Return a new element to stand in for that
   * element and its subtree, `null` to leave it out, or `undefined` to copy
   * it. The returned element is moved into the copy as it is, unchecked.
   */
  readonly replace?: (original: Element) => Element | null | undefined
}

export type VisualCopy =
  | {
      /**
       * The copy. It is inert, and must stay inert: it keeps its buttons,
       * links and ARIA references. Insert it outside any form, where its
       * controls would join that form's elements.
       */
      readonly node: HTMLElement
      /** Call once `node` is in the document: restores scroll offsets and matches running CSS animations to the original's. */
      attached(): void
      readonly refused?: undefined
    }
  | {
      readonly node?: undefined
      /**
       * `unsupported-content` for an iframe, object, embed, audio, custom
       * element (a hyphenated tag name, such as SVG `font-face`, or `is`) or
       * open shadow tree, and for `body` and `frameset`; `video-unsupported`
       * for a video. A closed shadow root cannot be seen or stripped. Without
       * `replace` it is cloned as it is if it is clonable; with `replace` it
       * is left out.
       */
      readonly refused: 'unsupported-content' | 'video-unsupported'
    }

/**
 * An inert copy of `root` that paints like it: field values, checked and
 * selected state, scroll offsets, 2D canvas bitmaps and
 * :hover/:active/:focus-visible twins (as `data-hover`, `data-active` and
 * `data-focus-visible`). It has no ids, runs no inline handler, takes no
 * autofocus, and joins no live radio group, accordion, form submission or
 * document named property.
 *
 * A copied `style` keeps only its implicitly scoped `@scope` rules, so the
 * copy relies on the live sheet for the rest: insert it while the original
 * stays connected in the same document tree. A copied `link`, `base`, `meta`
 * or `script` does nothing. A linked stylesheet's implicitly scoped rules
 * move into a `style` in its place, unless the sheet comes from another origin.
 *
 * snapDOM's own clone of the live node is outside this function: see
 * decision #61 for the inline `onload` it can still run.
 *
 * Content a copy cannot hold is refused unless `replace` stands in for it.
 */
export function createVisualCopy(root: HTMLElement, { replace }: VisualCopyOptions = {}): VisualCopy {
  // The copy steps test elements against this window's classes.
  // Node's getter: a form's control can be named ownerDocument.
  if (Object.getOwnPropertyDescriptor(Node.prototype, 'ownerDocument')?.get?.call(root) !== document) throw new Error('createVisualCopy: the root must belong to this document')
  const scrolls: ScrollOffsets = []
  const pairs: CopyPairs = []
  // Each stand-in waits behind a mark until the copy is complete: one may be
  // mounted elsewhere, and a refused copy must leave it there.
  const standIns = new Map<Element, Comment>()
  let kind: CopyKind = null
  // Opaque content outranks a video: a picture of the video would not let the copy hold it.
  const note = (found: CopyKind) => {
    if (found && kind !== 'opaque') kind = found
  }
  const copyOf = (original: Element): Element | null => {
    // SAFETY: cloning an element yields an element.
    const copy = original.cloneNode(false) as Element
    // At once: a refused copy is dropped before its state pass, and its image still loads.
    detachCopy(copy)
    if (original instanceof HTMLTemplateElement && copy instanceof HTMLTemplateElement) {
      copy.content.append(original.content.cloneNode(true))
    }
    pairs.push([original, copy])
    for (const child of original.childNodes) {
      // By node type: an element adopted from a frame is not an instance of this window's Element.
      // SAFETY: a node of the element type is an Element.
      const childCopy = child.nodeType === Node.ELEMENT_NODE ? standInFor(child as Element) : child.cloneNode(true)
      if (kind === 'opaque') return null
      if (childCopy) copy.append(childCopy)
    }
    return copy
  }
  const standInFor = (original: Element): Node | null => {
    const replacement = replace?.(original)
    if (replacement === undefined) {
      const found = copyKindOf(original)
      note(found)
      // A video's own children can still refuse the copy.
      if (found === 'video') for (const inner of original.querySelectorAll('*')) note(copyKindOf(inner))
      return found ? null : copyOf(original)
    }
    if (replacement && (root.contains(replacement) || replacement.contains(root) || standIns.has(replacement))) {
      throw new Error('createVisualCopy: replace must return a new element for each call, outside the original')
    }
    if (!replacement) return null
    const mark = document.createComment('')
    standIns.set(replacement, mark)
    return mark
  }
  note(copyKindOf(root))
  if (!replace || kind === 'video') {
    for (const element of root.querySelectorAll('*')) if (kind !== 'opaque') note(copyKindOf(element))
  }
  const copy = kind ? null : replace ? copyOf(root) : deepCopy(root, pairs)
  if (kind || !copy) return { refused: kind === 'video' ? 'video-unsupported' : 'unsupported-content' }
  for (const [replacement, mark] of standIns) mark.replaceWith(replacement)
  // Once the copy is whole, so each select already holds its options.
  for (const [original, target] of pairs) copyElementState(original, target, scrolls)
  // SAFETY: a copy of the root, which is an HTMLElement and never offered to replace, keeps its element type.
  const node = copy as HTMLElement
  node.inert = true
  return {
    node,
    attached() {
      applyCopyScrolls(scrolls)
      matchMotionPairs(pairs)
    },
  }
}

/** Each copied original with its copy, in document order. */
type CopyPairs = Array<readonly [Element, Element]>

function deepCopy(root: Element, pairs: CopyPairs): Node {
  const copy = root.cloneNode(true)
  if (!(copy instanceof Element)) return copy
  const copies = [copy, ...copy.querySelectorAll('*')]
  ;[root, ...root.querySelectorAll('*')].forEach((original, index) => {
    const target = copies[index]
    if (target) pairs.push([original, target])
  })
  return copy
}

/** Everything one copied element keeps and sheds (module preamble), for every binding's copy. */
export function copyElementState(original: Element, target: Element, scrolls: ScrollOffsets): void {
  detachCopy(target)
  if (original.localName === 'style') target.textContent = implicitScopeRules(original)
  else if (original.localName === 'link') {
    // A linked sheet's implicit scope is the link's parent, which the copy can only reach with a style of its own.
    const rules = implicitScopeRules(original)
    if (rules) {
      const style = document.createElement('style')
      style.textContent = rules
      const media = original.getAttribute('media')
      if (media) style.media = media
      target.replaceWith(style)
      return
    }
  }
  copyPseudoTwins(original, target)
  copyFieldState(original, target, scrolls)
  // drawImage throws for a canvas with no width or height.
  if (original instanceof HTMLCanvasElement && target instanceof HTMLCanvasElement && original.width && original.height) {
    target.getContext('2d')?.drawImage(original, 0, 0)
  }
}
