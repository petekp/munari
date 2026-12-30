// Installed copy — the visual copy a parent holds, updated in place when the
// content it copies changes.
//
// The law: a refresh keeps every element of the installed copy that still has
// a counterpart, and writes onto it only what differs. The result paints like
// the fresh copy it was given, so nothing in it transitions to its new values
// (`[data-munari-copy]` in style.css).
//
// The fault, 2026-12-22: each hover and press replaced the whole copy, and
// iOS WebKit withholds a tap's click when a clickable element is added to the
// page while it handles the tap (platform.md #56). In a Surface on the page
// 0 of 15 taps clicked on a button, a link, a checkbox and a text field, and
// 15 of 15 clicked beside it (iOS 26.2 Simulator, snapDOM). An inert copy lost
// them too, and a `visibility: hidden` one captured blank.
//
// Two kinds of node are never kept. A canvas is replaced, because its bitmap
// is not in the DOM to compare. A stand-in the caller made goes in as it is,
// because it can hold listeners and state a comparison cannot see.
//
// Ownership: domSnapshot.ts and elementCopy.ts build copies; this module puts
// them in their parent. Its callers restore the scroll offsets it returns and
// match motion, once the copy has a layout (decisions.md #143). A Three.js
// Surface's own copies follow their content change by change instead, with the
// writes exported here (surface/pageCopy.ts).

import type { ScrollOffsets } from './retainedMove'

export const INSTALLED_COPY = 'data-munari-copy'

interface CopyParts {
  readonly scrolls: ScrollOffsets
  /** Elements in the copy that the caller made, inserted as they are. */
  readonly standIns?: Iterable<Element>
}

export interface InstalledCopy {
  /** The copy in the parent: the one already there when it was updated, not the one given. */
  readonly node: HTMLElement
  /** The offsets to restore, on elements of `node`: the copy's, and zero for one that is no longer scrolled. */
  readonly scrolls: ScrollOffsets
  /** The element of `node` that shows `copied`, an element of the copy given. */
  shownBy(copied: Element): Element
}

interface Contents {
  scrolled: ReadonlySet<Element>
  standIns: ReadonlySet<Node>
}

const contentsOf = new WeakMap<Element, Contents>()

/** Makes `copy` what `parent` shows. `copy` is used up: its new nodes move into the copy that stays. */
export function installCopy(parent: Element, copy: HTMLElement, { scrolls, standIns = [] }: CopyParts): InstalledCopy {
  copy.setAttribute(INSTALLED_COPY, '')
  const installed = parent.firstElementChild
  const before = installed ? contentsOf.get(installed) : undefined
  const canUpdate = installed instanceof HTMLElement && before !== undefined && kindOf(installed) === kindOf(copy) && !(copy instanceof HTMLCanvasElement)
  const node = canUpdate ? installed : copy
  const added = new Set<Node>(standIns)
  const shown = new Map<Node, Node>()
  if (canUpdate) {
    updateNode(installed, copy, { shown, isReplaced: (child) => child instanceof HTMLCanvasElement || added.has(child) || before.standIns.has(child) })
    for (const sibling of [...parent.childNodes]) if (sibling !== installed) sibling.remove()
  } else parent.replaceChildren(copy)

  const shownBy = (copied: Element) => {
    const kept = shown.get(copied)
    return kept instanceof Element ? kept : copied
  }
  const offsets: ScrollOffsets = scrolls.map(([element, top, left]) => [shownBy(element), top, left])
  const scrolled = new Set(offsets.map(([element]) => element))
  for (const element of before?.scrolled ?? []) if (canUpdate && !scrolled.has(element)) offsets.push([element, 0, 0])
  contentsOf.set(node, { scrolled, standIns: added })
  return { node, scrolls: offsets, shownBy }
}

interface Update {
  /** Each node of the copy given, with the installed node now showing it. */
  readonly shown: Map<Node, Node>
  isReplaced(child: Node): boolean
}

/** One node can be updated to show another of the same kind. */
function kindOf(node: Node): string {
  return node instanceof Element ? `${node.namespaceURI} ${node.nodeName}` : node.nodeName
}

function updateNode(installed: Node, next: Node, update: Update): void {
  update.shown.set(next, installed)
  if (!(installed instanceof Element && next instanceof Element)) {
    if (installed.nodeValue !== next.nodeValue) installed.nodeValue = next.nodeValue
    return
  }
  // Read first: updating the children takes options out of `next`.
  const writeFieldState = readFieldState(next)
  updateAttributes(installed, next)
  updateChildren(installed, next, update)
  writeFieldState?.(installed)
}

/** Gives `installed` the attributes of `next`; true when that wrote any. */
export function updateAttributes(installed: Element, next: Element): boolean {
  let wrote = false
  for (const name of installed.getAttributeNames()) {
    if (next.hasAttribute(name)) continue
    installed.removeAttribute(name)
    wrote = true
  }
  for (const attribute of next.attributes) {
    if (installed.getAttribute(attribute.name) === attribute.value) continue
    if (attribute.name === 'style' && (installed instanceof HTMLElement || installed instanceof SVGElement)) {
      if (writeInlineStyle(installed, attribute.value)) wrote = true
      continue
    }
    // Copied as a node: the parser accepts names, such as `@click`, that setAttribute throws on.
    const copied = attribute.cloneNode()
    if (copied instanceof Attr) installed.setAttributeNode(copied)
    wrote = true
  }
  return wrote
}

interface WrittenStyle { readonly text: string, readonly attribute: string | null }

/** The text each element's inline style was last written from, and the attribute the browser made of it. */
const writtenStyles = new WeakMap<Element, WrittenStyle>()

/**
 * Writes an inline style through CSSOM. A content security policy without
 * 'unsafe-inline' ignores a style attribute a script sets, though not one that
 * `cloneNode` carries, so a fresh copy would show it (Chrome 159). False when
 * `text` is what it was last written from.
 */
function writeInlineStyle(element: HTMLElement | SVGElement, text: string): boolean {
  const written = writtenStyles.get(element)
  if (written?.text === text && written.attribute === element.getAttribute('style')) return false
  element.style.cssText = text
  writtenStyles.set(element, { text, attribute: element.getAttribute('style') })
  return true
}

/**
 * Pairs as many nodes of the two lists as it can without reordering them. The
 * ends pair first, so the table covers only what lies between two changes.
 */
function pairInOrder(old: readonly ChildNode[], fresh: readonly ChildNode[]): Map<Node, ChildNode> {
  const [was, now] = [old.map(kindOf), fresh.map(kindOf)]
  const pairs = new Map<Node, ChildNode>()
  const pair = (oldIndex: number, freshIndex: number): boolean => {
    const [kept, shown] = [old[oldIndex], fresh[freshIndex]]
    if (!kept || !shown || was[oldIndex] !== now[freshIndex]) return false
    pairs.set(shown, kept)
    return true
  }
  const shorter = Math.min(old.length, fresh.length)
  let head = 0
  while (head < shorter && pair(head, head)) head++
  let tail = 0
  while (tail < shorter - head && pair(old.length - 1 - tail, fresh.length - 1 - tail)) tail++

  const [oldEnd, freshEnd] = [old.length - tail, fresh.length - tail]
  const width = freshEnd - head + 1
  // The most pairs left from each old and fresh index on.
  const most = new Uint32Array((oldEnd - head + 1) * width)
  const at = (oldIndex: number, freshIndex: number) => (oldIndex - head) * width + freshIndex - head
  const mostFrom = (oldIndex: number, freshIndex: number) => most[at(oldIndex, freshIndex)] ?? 0
  for (let i = oldEnd - 1; i >= head; i--) {
    for (let j = freshEnd - 1; j >= head; j--) {
      most[at(i, j)] = was[i] === now[j] ? mostFrom(i + 1, j + 1) + 1 : Math.max(mostFrom(i + 1, j), mostFrom(i, j + 1))
    }
  }
  for (let i = head, j = head; i < oldEnd && j < freshEnd;) {
    if (pair(i, j)) { i++; j++ }
    else if (mostFrom(i + 1, j) >= mostFrom(i, j + 1)) i++
    else j++
  }
  return pairs
}

function updateChildren(installed: Element, next: Element, update: Update): void {
  const wanted = [...next.childNodes]
  const old = [...installed.childNodes].filter((child) => !update.isReplaced(child))
  const fresh = wanted.filter((child) => !update.isReplaced(child))
  const pairs = pairInOrder(old, fresh)

  const kept = new Set<Node>(pairs.values())
  for (const child of [...installed.childNodes]) if (!kept.has(child)) child.remove()
  let place = installed.firstChild
  for (const child of wanted) {
    const was = pairs.get(child)
    if (was) {
      place = was.nextSibling
      updateNode(was, child, update)
    } else installed.insertBefore(child, place)
  }
}

/** Gives `installed` the field state of `next`, once its own attributes and options are in place; true when they differed. */
export function updateFieldState(installed: Element, next: Element): boolean {
  if (hasSameFieldState(installed, next)) return false
  readFieldState(next)?.(installed)
  return true
}

function hasSameFieldState(installed: Element, next: Element): boolean {
  if (installed instanceof HTMLInputElement && next instanceof HTMLInputElement) {
    // A copy's file input stays empty.
    const sameValue = next.type === 'file' || installed.value === next.value
    return sameValue && installed.checked === next.checked && installed.indeterminate === next.indeterminate
  }
  if (installed instanceof HTMLTextAreaElement && next instanceof HTMLTextAreaElement) return installed.value === next.value
  if (installed instanceof HTMLSelectElement && next instanceof HTMLSelectElement) {
    return Array.from(next.options).every((option, index) => installed.options[index]?.selected === option.selected)
  }
  return true
}

/** Reads the state attributes omit, and returns what writes it once an element's own attributes and options are in place. */
function readFieldState(next: Element): ((installed: Element) => void) | null {
  if (next instanceof HTMLInputElement) {
    const { type, value, checked, indeterminate } = next
    return (installed) => {
      if (!(installed instanceof HTMLInputElement)) return
      // A file input's value can only be cleared: setting a chosen file's name throws.
      if (type !== 'file' && installed.value !== value) installed.value = value
      installed.checked = checked
      installed.indeterminate = indeterminate
    }
  }
  if (next instanceof HTMLTextAreaElement) {
    const { value } = next
    return (installed) => {
      if (installed instanceof HTMLTextAreaElement && installed.value !== value) installed.value = value
    }
  }
  if (next instanceof HTMLSelectElement) {
    const { multiple } = next
    const selected = Array.from(next.options, (option) => option.selected)
    return (installed) => {
      if (!(installed instanceof HTMLSelectElement)) return
      if (!multiple) installed.selectedIndex = selected.indexOf(true)
      else selected.forEach((isSelected, index) => {
        const option = installed.options[index]
        if (option) option.selected = isSelected
      })
    }
  }
  return null
}
