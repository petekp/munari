// Unseen attributes — `aria-*` and `data-*` writes that cannot change a
// picture of the content.
//
// The law: no browser paints these attributes by themselves. One reaches the
// picture only when a style rule reads it, in a selector or through `attr()`,
// when a custom element answers it, or when the capture itself reads it. Every
// other write is no change of the picture, so it asks for no capture. What
// cannot be checked counts as read: a stylesheet the page cannot open, such as
// one from another origin without CORS, and every attribute of content that
// holds a custom element or stands in one, since its code can answer any write.
// A write that came with a changed form control is kept too, because a
// control's value and checked state make no record of their own.
//
// The faults, measured 2026-12-31: in a trial of the lab's Knobs, each dial's
// display was drawn apart from the card, so a turn wrote only `aria-valuenow`
// and `aria-valuetext` on the card. No rule reads them, and each step still
// copied the whole card: about 12 ms to clone it in headless Chrome on the M2,
// with snapDOM, at 3 device px per px. And the first
// version of this check looked around each written element, so one rebuilt
// element copy of 1,000 elements read the same stylesheet about 1,000 times.
// It now looks once a batch, around the observed content.
//
// The limits: a rule edited in place, a closed shadow root on a built-in
// element, and a script that reads the attribute and then draws into a canvas
// are not seen. Each leaves the old picture until the next change or an
// explicit repaint.
//
// Ownership: this module reads one batch. Each observer applies it between the
// filters of captureWrites.ts and restoredWrites.ts.

import { ACTIVE_ATTR, HOVER_ATTR } from '../pointer/twins'
import { SURFACE_ANCHOR_ATTRIBUTE } from '../mapping/surfaceAnchors'
import { hasOpenShadowRoot, isCustomElement } from './customElements'

const CHECKED = /^(?:aria|data)-[-\w]+$/
// The twins have their own wait (settledLook.ts), the anchor names a place the
// frame reports, and a snapDOM copy reads the rest from the page.
const READ_BY_CAPTURE = new Set([
  HOVER_ATTR, ACTIVE_ATTR, SURFACE_ANCHOR_ATTRIBUTE, 'data-focus-visible', 'data-capture', 'data-placeholder-text',
  'data-src', 'data-lazy-src', 'data-original', 'data-hi-res-src', 'data-srcset', 'data-lazy-srcset',
])
const NAMES = /(?:aria|data)-[-\w]+/gi

interface SheetNames {
  /** Every rule the sheet held when it was read, nested ones after the rule that holds them. */
  readonly rules: readonly CSSRule[]
  readonly imported: readonly CSSStyleSheet[]
  readonly names: readonly string[]
}

const sheets = new WeakMap<CSSStyleSheet, SheetNames>()

const isStyledRoot = (node: Node): node is Document | ShadowRoot => 'adoptedStyleSheets' in node
const isElement = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE
const isImport = (rule: CSSRule): rule is CSSImportRule => 'styleSheet' in rule
const holdsRules = (rule: CSSRule): rule is CSSGroupingRule => 'cssRules' in rule

function rulesIn(list: CSSRuleList, rules: CSSRule[] = []): CSSRule[] {
  // By index: the list's iterator takes about four times as long (M4 Max, headless Chrome, 6,000 rules).
  for (let index = 0; index < list.length; index++) {
    const rule = list[index]
    if (!rule) continue
    rules.push(rule)
    if (holdsRules(rule)) rulesIn(rule.cssRules, rules)
  }
  return rules
}

/** Adds the names a sheet's rules read, and answers false when the page cannot read them all. */
function addSheet(sheet: CSSStyleSheet, names: Set<string>): boolean {
  let list: CSSRuleList
  try {
    list = sheet.cssRules
  } catch {
    return false
  }
  const rules = rulesIn(list)
  let found = sheets.get(sheet)
  if (found?.rules.length !== rules.length || found.rules.some((rule, index) => rule !== rules[index])) {
    const imports = rules.filter(isImport).map((rule) => rule.styleSheet)
    const imported = imports.filter((inner) => inner !== null)
    if (imported.length < imports.length) return false
    const text = Array.from(list, (rule) => rule.cssText).join('\n')
    found = { rules, imported, names: [...new Set(text.toLowerCase().match(NAMES))] }
    sheets.set(sheet, found)
  }
  for (const name of found.names) names.add(name)
  return found.imported.every((inner) => addSheet(inner, names))
}

/** The names that rules around `content` read, or null when something there may read any name. */
function namesReadAround(content: Element): ReadonlySet<string> | null {
  const names = new Set<string>()
  const addRoot = (root: Document | ShadowRoot) => [...root.styleSheets, ...root.adoptedStyleSheets].every((sheet) => addSheet(sheet, names))
  const addBelow = (tree: ParentNode): boolean => Array.from(tree.querySelectorAll('*')).every(addHost)
  const addHost = (element: Element): boolean => {
    if (isCustomElement(element)) return false
    const shadow = hasOpenShadowRoot(element) ? element.shadowRoot : null
    return !shadow || (addRoot(shadow) && addBelow(shadow))
  }
  let node: Node = content
  for (;;) {
    if (isElement(node) && !addHost(node)) return null
    if (isStyledRoot(node) && !addRoot(node)) return null
    const outer: Node | null = node instanceof ShadowRoot ? node.host : node.parentNode
    if (!outer) break
    node = outer
  }
  const hasReadPage = node.nodeType === Node.DOCUMENT_NODE && isStyledRoot(node)
  return hasReadPage && addBelow(content) ? names : null
}

const READS_ATTRIBUTE = /attr\(/i

/** The name one record wrote, or null when it is no attribute this module can judge. */
function checkedName({ type, target, attributeName }: MutationRecord): string | null {
  const name = attributeName?.toLowerCase() ?? ''
  if (type !== 'attributes' || !CHECKED.test(name) || READ_BY_CAPTURE.has(name)) return null
  return target instanceof Element && !READS_ATTRIBUTE.test(target.getAttribute('style') ?? '') ? name : null
}

/**
 * A batch observed on `content` or on elements around it, without the
 * `aria-*` and `data-*` records that cannot change a picture of it. Keeps
 * them all unless `controlsUnchanged` answers true. `selector` is one the
 * capture itself matches, such as what it excludes.
 */
export function withoutUnseenAttributes(
  records: readonly MutationRecord[], content: Element, controlsUnchanged: () => boolean, selector = '',
): MutationRecord[] {
  const checked = records.map(checkedName)
  const names = checked.some((name) => name !== null) ? namesReadAround(content) : null
  if (!names) return [...records]
  const matched = selector.toLowerCase()
  const seen = records.filter((_, index) => {
    const name = checked[index]
    return !name || names.has(name) || matched.includes(name)
  })
  return seen.length === records.length || controlsUnchanged() ? seen : [...records]
}
