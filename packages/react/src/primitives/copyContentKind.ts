// Copy content kinds — which content a visual copy can hold, decided one
// element at a time.
//
// The law: a copy refuses an element whose clone acts before any strip can
// reach it: one that loads a document, plays, constructs a custom element,
// carries a shadow tree the strip cannot see, or sets its window's handlers
// from its own attributes. Both bindings ask `copyKindOf`; element capture
// asks `elementCaptureRefusal`, which also refuses canvas and video pixels.
//
// The fault, 2026-12-19: a copied `<svg onresize>` set the live window's
// handler and its strip cleared it, and a clonable closed shadow tree ran its
// `<img onload>` in every copy (Chrome 159 headless; the shadow tree also in
// Firefox 162).
//
// Ownership: this module says what a copy may hold; domSnapshot.ts and
// elementCopy.ts make the copies and report a refusal.

/**
 * What one element asks of a copy. A clone of an `iframe`, `object` or `embed`
 * loads its document again, a custom element runs its constructor and
 * connected callback again, `audio` plays again (inert does not mute it), and
 * a shadow tree is cloned unstripped or not at all: the copy cannot hold
 * these. A `video` needs a picture of its current frame in its place.
 */
export type CopyKind = 'opaque' | 'video' | null

export function copyKindOf(element: Element): CopyKind {
  // Made in another window, such as a frame: this window's checks cannot read it.
  if (!(element instanceof Element)) return 'opaque'
  if (OPAQUE_ELEMENTS.has(element.localName) || isComponent(element) || setsWindowHandlers(element)) return 'opaque'
  return element.localName === 'video' ? 'video' : null
}

/**
 * A custom element, by tag name, `is` or constructor, or an element whose
 * shadow tree a clone would copy without the strip: an open one, or a
 * closed one made clonable.
 */
function isComponent(element: Element): boolean {
  return element.localName.includes('-') || element.hasAttribute('is') || isCustomizedBuiltIn(element) || hasOpenShadowRoot(element) || hasClonableClosedShadow(element)
}

export function hasOpenShadowRoot(element: Element): boolean {
  // A form cannot host a shadow tree, and its `shadowRoot` can be a control of that name.
  return element.localName !== 'form' && Boolean(element.shadowRoot)
}

// A `body` or `frameset` sets its window's event handlers from its own
// attributes, so stripping a copy's handler clears the live window's.
const OPAQUE_ELEMENTS = new Set(['iframe', 'object', 'embed', 'audio', 'body', 'frameset'])

/**
 * The `svg` handler attributes Chrome 159 sets on the window rather than the
 * element: `onabort` and `onerror` from any `svg`, and the rest from an
 * outermost one, which every shallow clone is. A copy's clone set the live
 * window's `onresize` again, and its strip then cleared it (Chrome 159
 * headless, 2026-12-19; Firefox 162 forwards none). So an `svg` that carries
 * one is refused, as `body` is.
 */
export const SVG_WINDOW_HANDLER_ATTRIBUTES = ['onabort', 'onerror', 'onresize', 'onscroll', 'onunload'] as const
const SVG_WINDOW_HANDLERS: ReadonlySet<string> = new Set(SVG_WINDOW_HANDLER_ATTRIBUTES)

/** An `svg` whose event attributes a clone would set on the live window. */
function setsWindowHandlers(element: Element): boolean {
  return element.localName === 'svg' && element.namespaceURI === SVG_NAMESPACE && element.getAttributeNames().some(name => SVG_WINDOW_HANDLERS.has(name))
}

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'
const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml'

/** The built-in element names that can host a shadow root (DOM, "valid shadow host name"). */
const SHADOW_HOST_NAMES = new Set(['article', 'aside', 'blockquote', 'body', 'div', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'main', 'nav', 'p', 'section', 'span'])

/** A document with no window: an element cloned into it loads and runs nothing. */
let windowless: Document | null = null

/**
 * A closed shadow tree made clonable. Script cannot see it, but every clone
 * copies it, a shallow one included, so its `<img onload>` ran again in each
 * copy (Chrome 159 and Firefox 162 headless, 2026-12-19). A shallow clone made
 * where nothing loads holds a shadow root only when the original's was
 * copied, and attaching another to it then throws. A closed tree that is not
 * clonable stays unseen: no clone copies it, and the copy shows the host's own
 * children.
 */
function hasClonableClosedShadow(element: Element): boolean {
  if (element.namespaceURI !== HTML_NAMESPACE || !SHADOW_HOST_NAMES.has(element.localName)) return false
  windowless ??= document.implementation.createHTMLDocument('')
  try {
    windowless.importNode(element, false).attachShadow({ mode: 'open' })
    return false
  } catch {
    return true
  }
}

/** A customized built-in made with `createElement(name, { is })` carries no `is` attribute. */
function isCustomizedBuiltIn(element: Element): boolean {
  // The prototype's: a form's `constructor` can be a control named "constructor".
  // SAFETY: getName takes any constructor and returns null for one that defines no custom element.
  return customElements.getName?.(Object.getPrototypeOf(element).constructor as CustomElementConstructor) != null
}

// Element capture draws canvas and video pixels from neither, and copies `body` as a `div`.
const CAPTURE_OPAQUE = new Set(['canvas', 'video', 'audio', 'iframe', 'object', 'embed', 'frameset'])

/** Why element capture cannot copy `node`, or null when it can. */
export function elementCaptureRefusal(node: Element): string | null {
  if (CAPTURE_OPAQUE.has(node.localName)) return `Element capture does not copy <${node.localName}> pixels. Exclude it or provide its frames separately.`
  if (isComponent(node)) return 'Element capture does not clone custom elements or shadow roots.'
  if (setsWindowHandlers(node)) return 'Element capture does not copy an <svg> whose event attributes set the window\'s handlers.'
  return null
}
