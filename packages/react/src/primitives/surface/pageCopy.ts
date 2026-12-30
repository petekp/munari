// Page copy — the copy of a Surface's live content, updated change by change.
//
// The law: after each update the copy equals one made afresh, and an update
// does work only for what changed. A mutation record names the elements to
// write. A few kinds of state change with no record: the pseudo-class twins,
// a field's value, a stylesheet's rules and an SVG attribute set through
// `baseVal`. Those are read again on each update, from the elements that can
// have them. A canvas's bitmap and an animation's time are taken again once an
// update finds a change. A forced update reads every node again. A child keeps
// its copy while it keeps its parent.
//
// The fault, 2026-12-30: each hover, press and typed letter cloned the whole
// content, wrote its state again and compared the markup as one string. The
// mouse crossing from row to row of a 1,000-element card in a Three.js scene
// cost 27.5 ms of main-thread time a row. `/gpu`, which keeps no copy while the
// scene holds the content, cost 7.7 ms (M5, headless Chrome 159,
// HTML-in-canvas).
//
// Two copies use this. The capture root's copy is drawn, so it carries scroll
// offsets and current canvas bitmaps. The placeholder holds the page slot's
// layout while the scene holds the live node. No one sees it, so it carries
// neither.
//
// Ownership: this module keeps one copy equal to the content. domSnapshot.ts
// owns what a copy keeps and sheds, pageCopyChanges.ts what counts as a
// change, and usePageCopySync.ts which copy is updated, and when.

import { matchMotion } from '@munari/core'
import { applyCopyScrolls, copyElementState, copyPseudoTwins } from '../domSnapshot'
import { INSTALLED_COPY, updateAttributes, updateFieldState } from '../installCopy'
import { readScrollOffsets } from '../retainedMove'

export type PageCopyRole = 'capture' | 'placeholder'

export interface PageCopy {
  readonly live: HTMLElement
  readonly node: HTMLElement
  readonly role: PageCopyRole
  /** The node of the copy that shows each live node. */
  readonly copyOf: WeakMap<Node, Node>
  /** Live elements that matched a pseudo-class with a twin at the last update. */
  twinned: ReadonlySet<Element>
  /** Live elements whose copies are scrolled. */
  scrolled: ReadonlySet<Element>
}

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'
const TWINNED = ':hover, :active, :focus-visible'
/** A copy writes these elements' text itself, so their children have no copies to update. */
const OWN_TEXT = 'style, link, script, template'

function markRoot(node: HTMLElement, role: PageCopyRole): void {
  node.dataset.munariSnapshot = ''
  // Its elements stay, so none may transition to a new value (decisions.md #143).
  node.setAttribute(INSTALLED_COPY, '')
  if (role === 'capture') return
  node.inert = true
  node.setAttribute('aria-hidden', 'true')
  node.style.visibility = 'hidden'
  // The live node in the capture root counts for the page; this copy must
  // not count again (copyCounterBalance.ts).
  node.style.contain = 'style'
}

/** Copies `original` and everything in it, and records which copied node shows which. */
function copySubtree(copyOf: WeakMap<Node, Node>, original: Node): Node {
  const holder = document.createDocumentFragment()
  holder.append(original.cloneNode(true))
  const originals = document.createTreeWalker(original)
  const copies = document.createTreeWalker(holder)
  const elements: Array<readonly [Element, Element]> = []
  for (let from: Node | null = original, to = copies.nextNode(); from && to; from = originals.nextNode(), to = copies.nextNode()) {
    copyOf.set(from, to)
    if (from instanceof Element && to instanceof Element) elements.push([from, to])
  }
  for (const [from, to] of elements) copyOf.set(from, copyElementState(from, to, []))
  const copy = holder.firstChild
  if (!copy) throw new Error('munari: a cloned node was missing from its copy')
  return copy
}

/**
 * Copies `live`, which must hold only content a copy can hold
 * (`unsupportedSnapshot`), into `parent`. A placeholder takes the place of
 * `previous` in one step: with the slot empty for a moment, the page could lose
 * its scroll position.
 */
export function installPageCopy(live: HTMLElement, role: PageCopyRole, parent: HTMLElement, previous?: PageCopy): PageCopy {
  const copyOf = new WeakMap<Node, Node>()
  const node = copySubtree(copyOf, live)
  if (!(node instanceof HTMLElement)) throw new Error('munari: the copy of a Surface is not an HTML element')
  markRoot(node, role)
  const page: PageCopy = { live, node, role, copyOf, twinned: twinnedIn(live), scrolled: new Set() }
  // The placeholder goes beside the live node, which has not left the slot yet.
  if (role === 'capture') parent.replaceChildren(node)
  else if (previous) previous.node.replaceWith(node)
  else parent.append(node)
  updateFields(page)
  if (role === 'capture') copyScrolls(page)
  matchMotion(live, node)
  return page
}

/**
 * The elements the next update or scroll may clone, for the content check that
 * runs before it: those whose attributes changed, and those cloned each time.
 * Fields are among them because grouping them can write to one after the check.
 */
export function clonedByUpdate(live: HTMLElement, records: readonly MutationRecord[]): ReadonlySet<Element> {
  // `:scope`, because HTML-in-canvas puts the content itself inside a canvas.
  const cloned = new Set<Element>(live.querySelectorAll('style, link, canvas, :scope canvas *, input, textarea'))
  for (const { type, target } of records) if (type === 'attributes' && target instanceof Element) cloned.add(target)
  return cloned
}

/**
 * Brings the copy level with the content after `records`. `force` reads every
 * node again, for a change that left no record.
 */
export function updatePageCopy(page: PageCopy, records: readonly MutationRecord[], force: boolean): void {
  let changed = force
  const wrote = (did: boolean) => { if (did) changed = true }
  const parents = new Set<Node>()
  const targets = new Set<Node>()
  for (const { type, target } of records) {
    // Content that has left is not copied again: a clone could run it.
    if (page.live.contains(target)) (type === 'childList' ? parents : targets).add(target)
  }
  for (const parent of parents) wrote(updateChildren(page, parent))
  if (force) addNodesIn(page.live, targets)
  for (const target of targets) wrote(updateNode(page, target))
  wrote(updateUnrecorded(page))
  if (!changed) return
  if (page.role === 'capture') {
    replaceCanvases(page)
    copyScrolls(page)
  }
  matchMotion(page.live, page.node)
}

function addNodesIn(live: HTMLElement, nodes: Set<Node>): void {
  const walker = document.createTreeWalker(live)
  for (let node: Node | null = live; node; node = walker.nextNode()) nodes.add(node)
}

/** Gives the copy of `element` its scroll offsets, and what a page can change as it scrolls with no record. */
export function scrollPageCopy(page: PageCopy, element: Element): void {
  const copy = shownCopy(page, element)
  if (page.role !== 'capture' || !copy) return
  applyCopyScrolls([[copy, element.scrollTop, element.scrollLeft]])
  page.scrolled = new Set([...page.scrolled, element])
  updateUnrecorded(page)
  replaceCanvases(page)
  matchMotion(page.live, page.node)
}

/** The copy of `original`, unless it has left the copy or `original` came with a parent not copied yet. */
function shownCopy(page: PageCopy, original: Element): Element | null
function shownCopy(page: PageCopy, original: Node): Node | null
function shownCopy(page: PageCopy, original: Node): Node | null {
  const copy = page.copyOf.get(original)
  return copy && page.node.contains(copy) ? copy : null
}

function updateChildren(page: PageCopy, original: Node): boolean {
  const copy = shownCopy(page, original)
  if (!copy || (original instanceof Element && original.matches(OWN_TEXT))) return false
  const kept = new Map<Node, Node>()
  for (const child of original.childNodes) {
    const shown = page.copyOf.get(child)
    if (shown?.parentNode === copy) kept.set(child, shown)
  }
  let changed = false
  const keptCopies = new Set(kept.values())
  // Before any is placed, so the ones that stay need no move.
  for (const child of [...copy.childNodes]) {
    if (keptCopies.has(child)) continue
    child.remove()
    changed = true
  }
  let place = copy.firstChild
  for (const child of original.childNodes) {
    const shown = kept.get(child)
    if (shown && shown === place) {
      place = place.nextSibling
      continue
    }
    copy.insertBefore(shown ?? copySubtree(page.copyOf, child), place)
    changed = true
  }
  return changed
}

function updateNode(page: PageCopy, original: Node): boolean {
  const copy = shownCopy(page, original)
  if (!copy) return false
  if (!(original instanceof Element && copy instanceof Element)) {
    if (copy.nodeValue === original.nodeValue) return false
    copy.nodeValue = original.nodeValue
    return true
  }
  // updateSheets replaces these whole.
  if (original.matches('style, link')) return false
  const fresh = original.cloneNode(false)
  if (!(fresh instanceof Element)) return false
  copyElementState(original, fresh, [])
  if (original === page.live && fresh instanceof HTMLElement) markRoot(fresh, page.role)
  return updateAttributes(copy, fresh)
}

/** Reads again each kind of state that can change with no record. */
function updateUnrecorded(page: PageCopy): boolean {
  let changed = false
  for (const graphic of page.live.getElementsByTagNameNS(SVG_NAMESPACE, '*')) if (updateNode(page, graphic)) changed = true
  if (updateFields(page)) changed = true
  if (updateTwins(page)) changed = true
  if (updateSheets(page)) changed = true
  return changed
}

function updateFields(page: PageCopy): boolean {
  let changed = false
  for (const field of page.live.querySelectorAll('input, textarea, select')) {
    const copy = shownCopy(page, field)
    if (copy && updateFieldState(copy, field)) changed = true
  }
  return changed
}

function twinnedIn(live: HTMLElement): ReadonlySet<Element> {
  const found = new Set<Element>(live.querySelectorAll(TWINNED))
  if (live.matches(TWINNED)) found.add(live)
  return found
}

function updateTwins(page: PageCopy): boolean {
  const twinned = twinnedIn(page.live)
  let changed = false
  for (const original of new Set([...twinned, ...page.twinned])) {
    const copy = shownCopy(page, original)
    if (!copy) continue
    const before = copy.getAttributeNames().join()
    copyPseudoTwins(original, copy)
    if (copy.getAttributeNames().join() !== before) changed = true
  }
  page.twinned = twinned
  return changed
}

/** A rule can be added to a sheet, and a linked sheet can load, without a record. */
function updateSheets(page: PageCopy): boolean {
  let changed = false
  for (const sheet of page.live.querySelectorAll('style, link')) {
    const copy = shownCopy(page, sheet)
    if (!copy) continue
    const clone = sheet.cloneNode(false)
    if (!(clone instanceof Element)) continue
    const fresh = copyElementState(sheet, clone, [])
    if (copy.isEqualNode(fresh)) continue
    copy.replaceWith(fresh)
    page.copyOf.set(sheet, fresh)
    changed = true
  }
  return changed
}

/** A bitmap is not in the DOM to compare, so any change takes a new one. */
function replaceCanvases(page: PageCopy): void {
  for (const canvas of page.live.querySelectorAll('canvas')) {
    shownCopy(page, canvas)?.replaceWith(copySubtree(page.copyOf, canvas))
  }
}

function copyScrolls(page: PageCopy): void {
  const offsets = readScrollOffsets(page.live)
  const scrolled = new Set(offsets.map(([element]) => element))
  for (const element of page.scrolled) if (!scrolled.has(element)) offsets.push([element, 0, 0])
  applyCopyScrolls(offsets.flatMap(([element, top, left]) => {
    const copy = shownCopy(page, element)
    return copy ? [[copy, top, left] as const] : []
  }))
  page.scrolled = scrolled
}
