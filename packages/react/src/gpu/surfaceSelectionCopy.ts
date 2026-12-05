// Lifting selection — the document selection drawn on the /gpu lifting copy.
//
// The law: while the lifting copy stands in for the live content, it shows
// the selection the live content has. A document holds one selection,
// anchored to the live nodes, and cloneNode copies none of it, so the copy
// draws the same ranges as a CSS Custom Highlight in the selection colours.
//
// The fault: the lifting frame showed the text unselected. gate:handoff-
// fidelity's /gpu html-in-canvas selection rows differed by 2,115 px Δ76 at
// DPR 1 and 7,972 px Δ76 at DPR 2 (2026-12-05).
//
// Ownership: surfaceDomHold installs and removes the copy; this module maps
// the ranges onto it and owns the registered highlight and its style. A
// range whose copy has left the document paints nothing, and the next copy
// prunes it.

const HIGHLIGHT_NAME = 'munari-lifting-selection'

// `getComputedStyle(el, '::selection')` reads transparent for the
// browser's default selection, so the default needs the system colour.
const HIGHLIGHT_STYLE = `::highlight(${HIGHLIGHT_NAME}) {
  background-color: var(--munari-selection-background, Highlight);
  color: var(--munari-selection-color);
}`

const TRANSPARENT = 'rgba(0, 0, 0, 0)'

let highlight: Highlight | null = null

function ensureHighlight(doc: Document): Highlight | null {
  const highlights = doc.defaultView?.CSS?.highlights
  if (!highlights) return null
  if (!highlight) {
    highlight = new Highlight()
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(HIGHLIGHT_STYLE)
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
  }
  if (highlights.get(HIGHLIGHT_NAME) !== highlight) highlights.set(HIGHLIGHT_NAME, highlight)
  return highlight
}

function pathFrom(root: Node, node: Node): number[] | null {
  const path: number[] = []
  for (let at: Node = node; at !== root; ) {
    const parent = at.parentNode
    if (!parent) return null
    path.push(Array.prototype.indexOf.call(parent.childNodes, at))
    at = parent
  }
  return path.reverse()
}

function follow(root: Node, path: readonly number[]): Node | null {
  let at: Node = root
  for (const index of path) {
    const next = at.childNodes[index]
    if (!next) return null
    at = next
  }
  return at
}

function mapNode(live: Node, copy: Node, node: Node): Node | null {
  const path = pathFrom(live, node)
  const mapped = path ? follow(copy, path) : null
  return mapped && mapped.nodeType === node.nodeType ? mapped : null
}

function mapRange(live: HTMLElement, copy: HTMLElement, range: Range): Range | null {
  const startsInside = live.contains(range.startContainer)
  const endsInside = live.contains(range.endContainer)
  const start = mapNode(live, copy, startsInside ? range.startContainer : live)
  const end = mapNode(live, copy, endsInside ? range.endContainer : live)
  if (!start || !end) return null
  const mapped = copy.ownerDocument.createRange()
  mapped.setStart(start, startsInside ? range.startOffset : 0)
  mapped.setEnd(end, endsInside ? range.endOffset : copy.childNodes.length)
  return mapped
}

function copySelectionColors(live: HTMLElement, copy: HTMLElement, range: Range): void {
  const view = live.ownerDocument.defaultView
  if (!view) return
  const walker = live.ownerDocument.createTreeWalker(live, NodeFilter.SHOW_ELEMENT)
  for (let node: Node | null = walker.currentNode; node; node = walker.nextNode()) {
    if (!(node instanceof Element) || !range.intersectsNode(node)) continue
    const style = view.getComputedStyle(node, '::selection')
    const background = style.backgroundColor
    if (!background || background === TRANSPARENT) continue
    const target = mapNode(live, copy, node)
    if (!(target instanceof HTMLElement || target instanceof SVGElement)) continue
    target.style.setProperty('--munari-selection-background', background)
    target.style.setProperty('--munari-selection-color', style.color)
  }
}

/** Draws the part of the document selection inside `live` on `copy`, a structural clone of it. */
export function mirrorSelectionOnCopy(live: HTMLElement, copy: HTMLElement): void {
  const doc = live.ownerDocument
  const selection = doc.getSelection()
  if (highlight) {
    for (const range of [...highlight]) {
      if (!range.startContainer.isConnected) highlight.delete(range)
    }
  }
  if (!selection || selection.isCollapsed) return
  const ranges: Range[] = []
  for (let index = 0; index < selection.rangeCount; index++) {
    const range = selection.getRangeAt(index)
    if (!range.intersectsNode(live)) continue
    const mapped = mapRange(live, copy, range)
    if (!mapped) continue
    copySelectionColors(live, copy, range)
    ranges.push(mapped)
  }
  if (ranges.length === 0) return
  const target = ensureHighlight(doc)
  for (const range of ranges) target?.add(range)
}
