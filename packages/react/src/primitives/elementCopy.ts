// Element copy — a kept visual copy of a page element the developer owns,
// laid out at the element's own sub-pixel phase, so that a capture of the
// copy matches the page pixel for pixel without any write to the element.
//
// The law: the subtree is cloned without running any component, media or
// custom element a second time, and every element's computed style is
// inlined, read exactly (Typed OM where the browser has it, because
// getComputedStyle rounds lengths to 6 significant digits). Pseudo-elements
// an author styles become generated rules. The root takes the element's
// border box and sits at the box's offset from the device pixel above and
// left of it, inside a store 2 CSS px larger: the layout share of that
// offset in left/top and the transform share in translate, because Chrome
// snaps the two differently. Holds inside the subtree are lifted while it
// is read. A copy that takes longer than one slice builds across tasks
// while the page keeps showing the element, and a change to the page
// between slices discards it, because a copy read at two moments shows a
// state the page never had. A hold's own writes are not such a change: an
// ElementSurface's hold going on mid-build restarted it and reported the copy
// behind (gate:gpu lag cases, m2, 2026-12-13).
//
// The faults (probe:element-capture, M2, Chrome 159, both engines at DPR 1
// and 2, 2026-12-12): sized by offsetWidth, the copy matched 1 of 15 hostile
// targets on all four runs; at the store's origin, 3; at the page's phase,
// 9. Lengths rounded to 6 digits drifted a 53-element article 0.125 px and
// missed it by 1,730 to 16,530 px. A held inner element showed hidden, by
// 10,560 to 43,552 px. At 0.32 ms per element, a synchronous build blocked
// a 60 Hz frame past about 50 elements.
//
// Ownership: this module builds a copy and says where the element's box
// lies in it, or refuses with a status code. The binding adopts the copy
// into its capture engine, decides when to rebuild, and maps the box
// (SurfaceSourceRuntime.setContentBox). Loaded by import() on a binding's
// first capture, so a page that captures nothing pays nothing for it.

import { documentTime, isPageHoldWrite, withPageHoldsLifted, HELD_PAGE_ATTRIBUTE } from '@munari/core'
import { copyFieldState } from './domSnapshot'
import { ELEMENT_COPY_LIMIT, FOREIGN_CAPTURE_SELECTOR } from './elementCopyContract'
import type { ScrollOffsets } from './retainedMove'
import type { SurfaceContentBox } from './surface/surfaceContentBoxes'
import type { SurfaceRefusalCode } from './surface/surfaceStatus'
import { counterFromOutside, counterNames, counterNamesIn, listOrdinal } from './elementCopyCounters'
import { autoHeight, placementOf } from './elementCopyPlacement'
import { authorPseudoSelectors, COPY_PSEUDO_RULES, declarationsOf, matchesAny, PSEUDOS, type Pseudo } from './elementCopyStyle'
import { withFocusLook, type CopyLooks, type FocusLook } from './elementCopyFocusLook'

export { focusLookBetween, type CopyLooks, type FocusLook } from './elementCopyFocusLook'

export type ElementCopyRefusal = Extract<SurfaceRefusalCode, 'unsupported-content' | 'table-part' | 'counter-outside' | 'content-too-large' | 'no-single-box'>

/** The element cannot be copied as the page shows it; `code` says why. */
export class ElementCopyRefused extends Error {
  constructor(readonly code: ElementCopyRefusal, message: string) {
    super(message)
    this.name = 'ElementCopyRefused'
  }
}

/** The element has no area yet. */
export class ElementCopyUnmeasured extends Error {}

export interface ElementCopy {
  /** The copy's root, placed for a store of `size`. */
  readonly root: HTMLElement
  /** The store's CSS size: the element's box and the margin its phase needs. */
  readonly size: readonly [number, number]
  /**
   * The element's border box inside the store, CSS px. A store drawn with
   * its top left at the element's rect moved by `paintShift`, less (x, y),
   * starts on a device pixel, so the copy's text lands where the page's does.
   */
  readonly box: SurfaceContentBox
  /** How far from its client rect the page paints the box, CSS px: nonzero where a layer rounds it to a device pixel (platform.md #51). */
  readonly paintShift: readonly [number, number]
  readonly scrolls: ScrollOffsets
  readonly looks: CopyLooks
  /** The document-timeline time the build began reading the page: the pose of the motion it copied. */
  readonly readAt: number
}

export interface ElementCopyOptions {
  /** Subtrees left out of the copy. */
  readonly exclude?: string
  /**
   * Focus taken off the element since the look was read: each value focus
   * changed is written back wherever the node still has its blurred value.
   */
  readonly focusLook?: FocusLook | null
  /** Aborting rejects the build with the signal's reason. */
  readonly signal?: AbortSignal
  /** Called each time the page changed between two slices and the build starts over. */
  readonly onRestart?: () => void
}

// ── constants ───────────────────────────────────────────────────────────

/**
 * The margin around the box. The box's offset from the device pixel above
 * it is under 2 device px (its layout and transform shares are each under
 * one), so under 2 CSS px at any device scale of 1 or more.
 */
const STORE_MARGIN = 2

/**
 * One slice of a build. Half a 120 Hz frame (8.3 ms), so a frame that also
 * runs the page and the scene keeps the other half.
 */
const SLICE_MS = 4

const OMIT = `head,script,style,link,meta,title,${FOREIGN_CAPTURE_SELECTOR}`
const OPAQUE = new Set(['canvas', 'video', 'audio', 'iframe', 'object', 'embed'])
const TABLE_PART = new Set(['table-row', 'table-cell', 'table-row-group', 'table-header-group', 'table-footer-group', 'table-column', 'table-column-group', 'table-caption'])
/** Inline elements that still lay out as one box with a width and height. */
const REPLACED = new Set(['img', 'input', 'textarea', 'select', 'svg'])
/**
 * The list-item counter shown in author content on the root. Chrome's
 * counter(list-item) there ignores the item's `value`, where its native
 * marker honors it (an item after `value="7"` showed 5 in content and 8
 * as a marker, probe:element-capture, 2026-12-12), so no number set on a
 * copied item reproduces both.
 */
const ROOT_LIST_ITEM = 'list-item (root)'
const FROZEN = 'animation:none!important;transition:none!important;'

let snapshotSequence = 0

/** A subtree the copy leaves out: one no copy reads, or one the caller excludes. */
function omitted(node: Element, exclude: string | undefined): boolean {
  return node.matches(OMIT) || Boolean(exclude && node.matches(exclude))
}

/**
 * The elements a copy of `element` would hold, counted up to `limit` + 1.
 * Subtrees the copy leaves out are not counted: they take no time to build,
 * and a document capture that excludes a large preview would otherwise be
 * refused for elements it never copies (issue #240).
 */
function copiedElements(element: HTMLElement, exclude: string | undefined, limit: number): number {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT, {
    acceptNode: node => node instanceof Element && omitted(node, exclude) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  })
  let count = 1
  while (count <= limit && walker.nextNode()) count++
  return count
}

// ── one build ────────────────────────────────────────────────────────────

interface Job {
  /** Copies elements until the queue is empty (true) or `deadline` passes. */
  run(deadline: number): boolean
  finish(): ElementCopy
}

/** The build a slice continues; null until the first slice starts it. */
interface JobSlot { current: Job | null }

function startCopy(element: HTMLElement, exclude: string | undefined, focusLook: FocusLook | null): Job {
  const snapshotId = snapshotSequence++
  const readAt = documentTime()
  const looks = new Map<Element, Map<string, string>>()
  const scratch = document.createElement('div').style
  const lookOf = (source: Element) => {
    let byPseudo = looks.get(source)
    if (!byPseudo) looks.set(source, byPseudo = new Map())
    return byPseudo
  }
  const documentRoot = element === document.body || element === document.documentElement
  const pseudoSelectors = authorPseudoSelectors()
  const excluded = (node: Element) => omitted(node, exclude)
  const refuseOpaque = (node: Element) => {
    if (OPAQUE.has(node.localName)) throw new ElementCopyRefused('unsupported-content', `Element capture does not copy <${node.localName}> pixels. Exclude it or provide its frames separately.`)
    if (node.localName.includes('-') || node.hasAttribute('is') || node.shadowRoot) throw new ElementCopyRefused('unsupported-content', 'Element capture does not clone custom elements or shadow roots.')
  }
  refuseOpaque(element)
  const rootDisplay = getComputedStyle(element).display
  if (TABLE_PART.has(rootDisplay)) throw new ElementCopyRefused('table-part', 'A table row, cell or section lays out only inside its table. Capture the table.')
  if (rootDisplay === 'contents' || (rootDisplay === 'inline' && !REPLACED.has(element.localName))) {
    throw new ElementCopyRefused('no-single-box', 'An inline element can break across lines, and display: contents has no box. Capture an element around it.')
  }

  const shell = (source: Element): Element => {
    const target = source.localName === 'html' || source.localName === 'body' ? document.createElement('div') : source.cloneNode(false)
    if (!(target instanceof Element)) throw new Error('Element capture copies elements.')
    return target
  }
  const root = shell(element)
  if (!(root instanceof HTMLElement)) throw new Error('Attach element capture to an HTML element containing the content.')
  const queue: [Element, Element][] = [[element, root]]
  let next = 0
  let index = 0
  const pseudoRules: string[] = []
  const scrolls: ScrollOffsets = []
  const shownCounters = new Set<string>()
  const resetCounters = new Set<string>()

  const pseudoRule = (source: Element, id: string, pseudo: Pseudo, listItem: boolean) => {
    const focused = focusLook?.get(source)?.get(`::${pseudo}`)
    const declared = pseudoDeclarations(source, pseudo, listItem)
    if (declared !== null) lookOf(source).set(`::${pseudo}`, declared)
    const shown = declared === null ? focused?.focusedOnly ?? null : withFocusLook(scratch, declared, focused)
    if (shown !== null) pseudoRules.push(`[data-api-snapshot="${id}"]::${pseudo}{${shown}${FROZEN}}`)
  }

  const pseudoDeclarations = (source: Element, pseudo: Pseudo, listItem: boolean): string | null => {
    const selectors = pseudoSelectors.get(pseudo)
    if (!selectors || !matchesAny(source, selectors)) return null
    if (pseudo === 'marker' && !listItem) return null
    if (pseudo === 'placeholder' && !(source instanceof HTMLInputElement || source instanceof HTMLTextAreaElement)) return null
    const computed = getComputedStyle(source, `::${pseudo}`)
    const content = computed.content
    if ((pseudo === 'before' || pseudo === 'after') && (!content || content === 'none' || content === 'normal')) return null
    for (const name of counterNames(content)) shownCounters.add(name === 'list-item' && source === element ? ROOT_LIST_ITEM : name)
    return Array.from(computed, name => `${name}:${computed.getPropertyValue(name)};`).join('')
  }

  const copyOne = (source: Element, target: Element) => {
    const id = `capture-${snapshotId}-${index++}`
    target.setAttribute('data-api-snapshot', id)
    target.removeAttribute('id')
    target.removeAttribute('autofocus')
    target.removeAttribute(HELD_PAGE_ATTRIBUTE)
    for (const name of target.getAttributeNames()) if (name.startsWith('on')) target.removeAttribute(name)
    const css = getComputedStyle(source)
    if (css.maskImage && css.maskImage !== 'none') throw new ElementCopyRefused('unsupported-content', 'Element capture does not support CSS mask-image.')
    for (const name of counterNamesIn(css.counterReset)) resetCounters.add(name)
    const declared = declarationsOf(source, css)
    lookOf(source).set('', declared)
    target.setAttribute('style', `${withFocusLook(scratch, declared, focusLook?.get(source)?.get(''))}${FROZEN}caret-color:transparent!important;`)
    const listItem = css.display.includes('list-item')
    for (const pseudo of PSEUDOS) pseudoRule(source, id, pseudo, listItem)
    for (const child of source.childNodes) {
      if (child instanceof Element) {
        if (excluded(child)) continue
        refuseOpaque(child)
        const copied = shell(child)
        target.append(copied)
        queue.push([child, copied])
      } else if (child.nodeType === Node.TEXT_NODE) target.append(child.cloneNode())
    }
    copyFieldState(source, target, scrolls)
    if (source instanceof HTMLInputElement && target instanceof HTMLInputElement) target.name = ''
  }

  return {
    run(deadline) {
      while (next < queue.length) {
        const pair = queue[next++]
        if (pair) copyOne(pair[0], pair[1])
        if (performance.now() > deadline) break
      }
      return next >= queue.length
    },
    finish() {
      // A counter shown inside but carried in from outside has a value script cannot read.
      for (const name of shownCounters) {
        if (name === ROOT_LIST_ITEM || (name !== 'list-item' && !resetCounters.has(name) && counterFromOutside(element, name))) {
          throw new ElementCopyRefused('counter-outside', `This content shows the CSS counter "${name === ROOT_LIST_ITEM ? 'list-item' : name}", whose value comes from outside it. Capture the element that resets the counter.`)
        }
      }
      const placement = placementOf(element, documentRoot)
      const [width, height] = placement.size
      if (width <= 0 || height <= 0) throw new ElementCopyUnmeasured('The capture element has no measurable area.')
      const css = getComputedStyle(element)
      Object.assign(root.style, {
        position: 'relative', inset: 'auto', margin: '0', float: 'none',
        transform: 'none', translate: `${placement.transform[0]}px ${placement.transform[1]}px`, rotate: 'none', scale: 'none',
        left: `${placement.layout[0]}px`, top: `${placement.layout[1]}px`,
        boxSizing: 'border-box', width: `${width}px`, height: `${height}px`,
        minWidth: '0', minHeight: '0', maxWidth: 'none', maxHeight: 'none',
      })
      // An explicit height would give a child's percentage height a base that
      // the page's auto height does not, so an auto height stays auto and
      // reaches the box through min-height.
      if (autoHeight(element)) Object.assign(root.style, { height: 'auto', minHeight: `${height}px` })
      // A percentage would resolve against the store, not the element's container.
      for (const side of ['top', 'right', 'bottom', 'left']) {
        if (root.style.getPropertyValue(`padding-${side}`).endsWith('%')) root.style.setProperty(`padding-${side}`, css.getPropertyValue(`padding-${side}`))
      }
      if (element instanceof HTMLLIElement && rootDisplay.includes('list-item')) {
        // A copied item has no list around it: give it the page's number.
        const ordinal = listOrdinal(element)
        root.setAttribute('value', String(ordinal))
        root.style.counterSet = `list-item ${ordinal}`
      }
      if (pseudoRules.length) {
        const style = document.createElement('style')
        style.setAttribute(COPY_PSEUDO_RULES, '')
        style.textContent = pseudoRules.join('\n')
        root.append(style)
      }
      const x = placement.layout[0] + placement.transform[0]
      const y = placement.layout[1] + placement.transform[1]
      return { root, size: [width + STORE_MARGIN, height + STORE_MARGIN], box: { x, y, width, height }, paintShift: placement.paintShift, scrolls, looks, readAt }
    },
  }
}

// ── slicing ──────────────────────────────────────────────────────────────

/**
 * Let the browser render and take input. A MessageChannel task, not
 * scheduler.yield(): a yield continuation runs ahead of rendering, so a
 * build of cms-128 held frames for 117 ms where task yields held none past
 * 16.8 ms, for the same 760–780 ms of building (probe:element-capture,
 * m2 headless Chrome at 60 Hz, 2026-12-12).
 */
function yieldToBrowser(): Promise<void> {
  return new Promise(resolve => {
    const channel = new MessageChannel()
    channel.port1.onmessage = () => resolve()
    channel.port2.postMessage(null)
  })
}

/**
 * One slice of a build, with the subtree's holds lifted: starts the copy on
 * the first slice and returns it from the slice that copies the last element.
 */
function slice(element: HTMLElement, options: ElementCopyOptions, job: JobSlot, budget: number): ElementCopy | null {
  const deadline = performance.now() + budget
  return withPageHoldsLifted(element, () => {
    job.current ??= startCopy(element, options.exclude, options.focusLook ?? null)
    return job.current.run(deadline) ? job.current.finish() : null
  })
}

/**
 * Whether a record changes what a slice reads. A hold's own writes do not:
 * each slice lifts the holds before it reads.
 */
const changesContent = (record: MutationRecord) => !isPageHoldWrite(record)

/** Builds the copy in one slice or across several; null when the page changed between them. */
async function attempt(element: HTMLElement, options: ElementCopyOptions, budget: number): Promise<ElementCopy | null> {
  const job: JobSlot = { current: null }
  let watch: MutationObserver | null = null
  // The browser delivers records to the callback at the end of the task
  // that made them, which runs while the build yields, so takeRecords()
  // alone would never see a change made between slices.
  let changed = false
  try {
    for (;;) {
      if (changed || watch?.takeRecords().some(changesContent)) return null
      const copy = slice(element, options, job, budget)
      // What lifting the holds wrote, taken before a callback can see it.
      watch?.takeRecords()
      if (copy) return copy
      if (!watch) {
        watch = new MutationObserver(records => { if (records.some(changesContent)) changed = true })
        watch.observe(element, { subtree: true, childList: true, attributes: true, characterData: true })
        watch.observe(document.head, { subtree: true, childList: true, attributes: true, characterData: true })
        for (let parent = element.parentElement; parent; parent = parent.parentElement) watch.observe(parent, { attributes: true })
      }
      await yieldToBrowser()
      options.signal?.throwIfAborted()
    }
  } finally {
    watch?.disconnect()
  }
}

/**
 * Build a kept copy of `element`. Rejects with ElementCopyRefused for
 * content no copy can match, with ElementCopyUnmeasured while it has no
 * area, and with the signal's reason when aborted.
 */
export async function buildElementCopy(element: HTMLElement, options: ElementCopyOptions = {}): Promise<ElementCopy> {
  const { exclude, signal } = options
  if (element.ownerDocument !== document) throw new ElementCopyRefused('unsupported-content', 'Element capture uses elements in the current document.')
  if (copiedElements(element, exclude, ELEMENT_COPY_LIMIT) > ELEMENT_COPY_LIMIT) {
    throw new ElementCopyRefused('content-too-large', `Element capture copies at most ${ELEMENT_COPY_LIMIT} elements, and this one holds more. Capture a smaller element, or exclude part of it.`)
  }
  for (;;) {
    signal?.throwIfAborted()
    const copy = await attempt(element, options, SLICE_MS)
    if (copy) return copy
    options.onRestart?.()
  }
}