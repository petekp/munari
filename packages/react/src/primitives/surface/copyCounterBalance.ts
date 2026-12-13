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
// contents` element, so neither is counted.
//
// The fault: with a copy in the dock, the items after a Surface in an `<ol>`
// renumbered, at rest on the root binding and through each lift's warm-up on
// /gpu, on both engines: 215 to 752 px at DPR 1 and 2 (gate:handoff-fidelity
// fixture/list, M2, Chrome 159, 2026-12-12). A hidden copy that only holds
// the page's layout is contained instead (surfacePageSnapshot.ts), since no
// one sees its numbers.
//
// The limits: in a reversed list the start is the number of list items, which
// the copy and the balance both raise, so the numbers stay wrong while a copy
// is shown. A copy that resets or sets a counter cannot be balanced
// (decisions.md #127).
//
// Ownership: each binding follows its own capture root with
// followCopyCounters; this module only reads the copy and writes the balance.

const STEPS = /([-\w]+)\s+(-?\d+)/g

/** Each counter's net step across `root` and its subtree, as the page applies them. */
export function copyCounterSteps(root: Element): Map<string, number> {
  const steps = new Map<string, number>()
  const add = (css: CSSStyleDeclaration) => {
    const named = css.counterIncrement === 'none' ? [] : [...css.counterIncrement.matchAll(STEPS)]
    for (const [, name, by] of named) if (name) steps.set(name, (steps.get(name) ?? 0) + Number(by))
    const listItem = css.display.split(' ').includes('list-item')
    if (listItem && !named.some(([, name]) => name === 'list-item')) steps.set('list-item', (steps.get('list-item') ?? 0) + 1)
  }
  const visit = (element: Element) => {
    const css = getComputedStyle(element)
    if (css.display === 'none') return
    if (css.display !== 'contents') {
      add(css)
      for (const pseudo of ['::before', '::after']) {
        const generated = getComputedStyle(element, pseudo)
        if (generated.content !== 'none' && generated.content !== 'normal') add(generated)
      }
    }
    for (const child of element.children) visit(child)
  }
  visit(root)
  return steps
}

const BALANCE_STYLE = 'position:absolute;width:0;height:0;margin:0;padding:0;border:0;overflow:hidden;visibility:hidden;list-style:none;pointer-events:none;'

function writeBalance(balance: HTMLElement, steps: Map<string, number>): boolean {
  const taken = [...steps].filter(([, by]) => by !== 0)
  if (!taken.length) return false
  const display = steps.get('list-item') ? 'list-item' : 'block'
  balance.style.cssText = `${BALANCE_STYLE}display:${display};counter-increment:${taken.map(([name, by]) => `${name} ${-by}`).join(' ')};`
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
  const sync = () => {
    const copy = captureRoot.firstElementChild
    const host = hostIn(dock, captureRoot)
    const copied = copy !== null && copy !== live()
    if (!host || !copied || !writeBalance(balance, copyCounterSteps(copy))) {
      balance.remove()
      return
    }
    if (balance.nextElementSibling !== host) dock.insertBefore(balance, host)
  }
  sync()
  // The dock too: a host docked after the copy was installed needs its balance.
  const observer = new MutationObserver(sync)
  observer.observe(captureRoot, { childList: true })
  observer.observe(dock, { childList: true })
  return () => { observer.disconnect(); balance.remove() }
}
