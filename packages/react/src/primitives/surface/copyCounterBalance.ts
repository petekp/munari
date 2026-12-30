// Copy counter balance — a zero-size element that takes back the counter
// steps of a copy of a Surface's content, so the page numbers as if the copy
// were not there.
//
// The law: whenever the capture root holds a copy while the page holds the
// live content, an element just before the capture host steps every counter
// the copy steps by the opposite amount. The copy keeps the number the page
// shows, because it comes after the live content and the balance, and the
// items after the Surface keep theirs. Chrome counts list numbering only on
// list-item boxes: a block with `counter-increment: list-item -1` changed no
// number, so the balance is a list-item while it takes back list items.
// Counters do not step in a `display: none` subtree or on a `display:
// contents` element, so neither is counted. A step inside a counter's
// nested scope (after a `counter-reset` on an element, its descendants and
// its following siblings) or inside style containment does not reach the
// page's counter, so neither is counted either. An `<ol>`, `<ul>` or
// `<menu>` nests `list-item` with no `counter-reset` in its computed style:
// counted from that style alone, a nested `<ul>` in the list fixture's item
// was taken back too, and the items after it numbered 2 low (235 px, M2,
// Chrome 159, 2026-12-13).
//
// The fault: with a copy in the dock, the items after a Surface in an `<ol>`
// renumbered, at rest on the root binding and through each lift's warm-up on
// /gpu, on both engines: 215 to 752 px at DPR 1 and 2 (gate:handoff-fidelity
// fixture/list, M2, Chrome 159, 2026-12-12). A hidden copy that only holds
// the page's layout is contained instead (pageCopy.ts), since no
// one sees its numbers.
//
// The limits: in a reversed list the start is the number of list items, which
// the copy and the balance both raise, so the numbers stay wrong while a copy
// is shown. A copy that resets or sets a counter cannot be balanced
// (decisions.md #128).
//
// Ownership: each binding follows its own capture root with
// followCopyCounters; this module only reads the copy and writes the balance.

import { containsStyle, counterNamesIn, counterValues, isListItem, LIST } from '../cssCounters'
import { generatedPseudos } from '../generatedContent'

const NO_SCOPES: ReadonlySet<string> = new Set()

/** Each counter's net step across `root` and its subtree, as the page applies them. */
export function copyCounterSteps(root: Element): Map<string, number> {
  const steps = new Map<string, number>()
  const add = (css: CSSStyleDeclaration, nested: ReadonlySet<string>) => {
    const named = counterValues(css.counterIncrement)
    for (const [name, by] of named) if (!nested.has(name)) steps.set(name, (steps.get(name) ?? 0) + (by ?? 1))
    if (isListItem(css) && !nested.has('list-item') && !named.some(([name]) => name === 'list-item')) steps.set('list-item', (steps.get('list-item') ?? 0) + 1)
  }
  // Returns the counters nested for the element's following siblings.
  const visit = (element: Element, nested: ReadonlySet<string>): ReadonlySet<string> => {
    const css = getComputedStyle(element)
    if (css.display === 'none' || containsStyle(css)) return nested
    if (css.display === 'contents') {
      let forChildren = nested
      for (const child of element.children) forChildren = visit(child, forChildren)
      return nested
    }
    const reset = counterNamesIn(css.counterReset)
    if (element.matches(LIST)) reset.push('list-item')
    const inner = reset.length ? new Set([...nested, ...reset]) : nested
    add(css, inner)
    for (const generated of generatedPseudos(element)) add(generated, inner)
    let forChildren = inner
    for (const child of element.children) forChildren = visit(child, forChildren)
    return inner
  }
  visit(root, NO_SCOPES)
  return steps
}

const BALANCE_STYLE = 'position:absolute;width:0;height:0;margin:0;padding:0;border:0;overflow:hidden;visibility:hidden;list-style:none;pointer-events:none;'

function writeBalance(balance: HTMLElement, steps: Map<string, number>): boolean {
  const taken = [...steps].filter(([, by]) => by !== 0)
  if (!taken.length) return false
  const display = steps.get('list-item') ? 'list-item' : 'block'
  const style = `${BALANCE_STYLE}display:${display};counter-increment:${taken.map(([name, by]) => `${name} ${-by}`).join(' ')};`
  // Rewriting the same text would restyle the page's counters for nothing.
  if (balance.getAttribute('style') !== style) balance.setAttribute('style', style)
  return true
}

/** The child of `dock` that holds `captureRoot`: the capture host. */
function hostIn(dock: HTMLElement, captureRoot: HTMLElement): HTMLElement | null {
  let at: HTMLElement = captureRoot
  while (at.parentElement && at.parentElement !== dock) at = at.parentElement
  return at.parentElement === dock ? at : null
}

/**
 * Keeps a balance before the capture host in `dock` for whatever copy
 * `captureRoot` holds other than `live()`, from now until the returned stop.
 */
export function followCopyCounters(dock: HTMLElement, captureRoot: HTMLElement, live: () => Element | null): () => void {
  const balance = dock.ownerDocument.createElement('div')
  balance.setAttribute('aria-hidden', 'true')
  balance.dataset.munariCounterBalance = ''
  const place = () => {
    const copy = captureRoot.firstElementChild
    const host = hostIn(dock, captureRoot)
    const copied = copy !== null && copy !== live()
    if (!host || !copied || !writeBalance(balance, copyCounterSteps(copy))) balance.remove()
    else if (balance.nextElementSibling !== host) dock.insertBefore(balance, host)
  }
  // The balance's own move is a dock record: dropped, it does not walk the copy again.
  const sync = () => {
    place()
    observer.takeRecords()
  }
  place()
  // The dock too: a host docked after the copy was installed needs its balance.
  const observer = new MutationObserver(sync)
  // The copy is updated in place (pageCopy.ts, installCopy.ts), so any change inside it can change its steps.
  observer.observe(captureRoot, { childList: true, subtree: true, attributes: true, characterData: true })
  observer.observe(dock, { childList: true })
  return () => { observer.disconnect(); balance.remove() }
}
