// Copied name rules — the page's own style rules, extended in memory to match
// the values a copy keeps in `data-munari-*` (copiedNames.ts).
//
// The law: a rule that names a held value gains selectors that match a copy,
// with the specificity it had, so it stays in its place in the cascade.
// `#card button` becomes `#card button, :where([data-munari-id="card"]):not(#card) button`.
// Only rules that name a held value change, plus rules that match a pattern of
// values, such as `[id^="card-"]`. When the last holder that needs a rule
// releases it, the rule gets its own selector back, unless the page has
// changed the rule since. The release settles in a microtask, so Strict Mode's
// unmount and remount leaves the rules alone.
//
// One registry serves the document, under a global symbol, so two Surfaces or
// two copies of this library on one page extend a rule once.
//
// Rejected by measurement on 2026-12-23 (decisions.md #144): writing computed
// styles on the copy cost 66 ms for 120 elements and went stale on a theme
// change, and a second sheet for copies could not express `:not(#id)`.
//
// The limits: a stylesheet from another origin without CORS headers cannot be
// read. A rule that a script adds reaches the copy when the content is next
// copied. `@scope` limits cannot be written, so a rule whose limits name a held
// value is replaced once, in place, and stays extended.
//
// This module imports nothing. An import it shared with the page's first chunk
// made Vite split that chunk in three, 3.8 KB gzip more on the root entry
// (gate:payload's `surface`, 2026-12-23).
//
// Ownership: this module owns the page's selectors. It builds no copy.

const NAMES_A_VALUE = /#|\[\s*(?:id|name|for|form)\b/i
const EXTENDED = /\[data-munari-(?:id|name|for|form)\b/
const NAME_ATTRIBUTE = /^\[\s*(id|name|for|form)(?=\s*(?:[~|^$*]?=|\]))/i
const ESCAPE = /^\\(?:[0-9a-f]{1,6}\s?|[^])/i
const isNameCharacter = (char: string) => /[-\w]/.test(char) || char > '~'

/** A part of a selector that names a value: `#card` or `[name="city"]`. */
interface NamePart {
  readonly start: number
  readonly end: number
  /** How many functional pseudo-classes it is inside. */
  readonly depth: number
  /** The same test on the attribute a copy keeps the value in. */
  readonly kept: string
  /** The value as `writtenIn` writes it; null when the part matches a pattern of values. */
  readonly value: string | null
}

const escapeEnd = (text: string, at: number) => at + (ESCAPE.exec(text.slice(at, at + 8))?.[0].length ?? 1)

function stringEnd(text: string, at: number): number {
  let end = at + 1
  while (end < text.length && text[end] !== text[at]) end = text[end] === '\\' ? escapeEnd(text, end) : end + 1
  return end + 1
}

function attributeEnd(text: string, at: number): number {
  let end = at + 1
  while (end < text.length && text[end] !== ']') {
    const char = text[end]
    if (char === '"' || char === "'") end = stringEnd(text, end)
    else end = char === '\\' ? escapeEnd(text, end) : end + 1
  }
  return end + 1
}

function identifierEnd(text: string, at: number): number {
  let end = at
  while (end < text.length && (text[end] === '\\' || isNameCharacter(text[end] ?? ''))) end = text[end] === '\\' ? escapeEnd(text, end) : end + 1
  return end
}

/** The name parts of a serialized selector list, and the positions of its own commas. */
function partsOf(selector: string) {
  const names: NamePart[] = []
  const commas: number[] = []
  let depth = 0
  for (let start = 0; start < selector.length;) {
    const char = selector[start] ?? ''
    let end = start + 1
    if (char === '\\') end = escapeEnd(selector, start)
    else if (char === '"' || char === "'") end = stringEnd(selector, start)
    else if (char === '(') depth++
    else if (char === ')') depth--
    else if (char === ',' && depth === 0) commas.push(start)
    else if (char === '#') {
      end = identifierEnd(selector, end)
      const id = selector.slice(start + 1, end)
      names.push({ start, end, depth, kept: `[data-munari-id=${id}]`, value: id })
    } else if (char === '[') {
      end = attributeEnd(selector, start)
      const attribute = selector.slice(start, end)
      const [head, name = ''] = NAME_ATTRIBUTE.exec(attribute) ?? []
      if (head) {
        const test = attribute.slice(head.length)
        const oneValue = test.startsWith('="') && !/ [is]\]$/.test(test)
        names.push({ start, end, depth, kept: `[data-munari-${name.toLowerCase()}${test}`, value: oneValue ? test.slice(1, -1) : null })
      }
    }
    start = end
  }
  return { names, commas }
}

/**
 * `selector`, extended to match a copy wherever it names a value. An attribute
 * test, and any part inside a functional pseudo-class, matches either way in
 * place. An id outside one gains a selector instead, because `:is(#id, …)`
 * would count as an id on the copy's attribute only by counting the same on
 * the live element. A copy sits inside live elements and holds none, so the
 * last ids of a selector match in the copy: n of them add n selectors.
 */
export function withCopiedNames(selector: string): string {
  const { names, commas } = partsOf(selector)
  return [-1, ...commas].map((comma, index) => {
    const start = comma + 1
    const end = commas[index] ?? selector.length
    const own = names.filter((part) => part.start >= start && part.end <= end)
    const outer = own.filter((part) => part.depth === 0 && selector[part.start] === '#')
    const matching = (livePart: number) => {
      let written = ''
      let at = start
      for (const part of own) {
        const live = selector.slice(part.start, part.end)
        const position = outer.indexOf(part)
        written += selector.slice(at, part.start)
        if (position < 0) written += `:is(${live},${part.kept})`
        else if (position < livePart) written += live
        // `:not(#id)` counts as the id does.
        else written += `:where(${part.kept}):not(${live})`
        at = part.end
      }
      return written + selector.slice(at, end)
    }
    return Array.from({ length: outer.length + 1 }, (_, kept) => matching(outer.length - kept)).join(',')
  }).join(',')
}

/** `value` as a serialized selector writes it, after `#` and in an attribute test. */
const writtenIn = (value: string) => [CSS.escape(value), `"${value.replace(/["\\]/g, (char) => `\\${char}`)}"`]

type StyledRoot = Document | ShadowRoot
type RuleOwner = CSSStyleSheet | CSSGroupingRule

export interface NameHold {
  /** Extends the rules in `root` that name one of `values`. Values it held before stay held. */
  update(root: Node, values: readonly string[]): void
  release(): void
}

interface SheetRecord {
  /** What the sheet looked like when its rules were last read. */
  count: number
  last: CSSRule | undefined
  /** Every value its rules named when they were read, so a new value reads again only a sheet that names it. */
  readonly named: Set<string>
  readonly extended: Map<CSSStyleRule, { readonly original: string; readonly written: string }>
}

const isStyledRoot = (root: Node): root is StyledRoot => 'styleSheets' in root
const isScope = (rule: CSSRule): rule is CSSScopeRule => 'start' in rule && 'end' in rule
const isImport = (rule: CSSRule): rule is CSSImportRule => 'styleSheet' in rule
const holdsRules = (rule: CSSRule): rule is CSSGroupingRule => 'cssRules' in rule

function createRegistry() {
  // Roots and sheets are held weakly: a hold can outlive its shadow root, and
  // must not keep it in memory.
  const holders = new Set<{ readonly names: Set<string>; readonly roots: Set<WeakRef<StyledRoot>> }>()
  const following = new Set<WeakRef<StyledRoot>>()
  const rootRefs = new WeakMap<StyledRoot, WeakRef<StyledRoot>>()
  const sheets = new Set<WeakRef<CSSStyleSheet>>()
  const records = new WeakMap<CSSStyleSheet, SheetRecord>()
  const unreadable = new Set<string | null>()
  let names = new Set<string>()
  let settling = false
  let warns = false

  const valuesNamedIn = (selector: string) => NAMES_A_VALUE.test(selector) && !EXTENDED.test(selector) ? partsOf(selector).names.map(({ value }) => value) : []
  const isHeld = (value: string | null) => value === null ? names.size > 0 : names.has(value)

  const rulesOf = (sheet: CSSStyleSheet): CSSRuleList | null => {
    try {
      return sheet.cssRules
    } catch (error) {
      const hidden = error instanceof DOMException && error.name === 'SecurityError'
      if (hidden && warns && !unreadable.has(sheet.href)) {
        unreadable.add(sheet.href)
        console.warn(`[munari] The page cannot read the stylesheet ${sheet.href}, so any rule in it that names an id or a control's name does not style a Surface's copy. Serve it from this origin, or with CORS headers and \`crossorigin\` on its link. A stylesheet with only font rules needs no change.`)
      }
      return null
    }
  }

  const namesHeldValue = (selector: string, { named }: SheetRecord) => {
    const values = valuesNamedIn(selector)
    for (const value of values) if (value !== null) named.add(value)
    return values.some(isHeld)
  }

  const extendStyleRule = (rule: CSSStyleRule, record: SheetRecord) => {
    const original = rule.selectorText
    if (!namesHeldValue(original, record)) return
    rule.selectorText = withCopiedNames(original)
    if (rule.selectorText !== original) record.extended.set(rule, { original, written: rule.selectorText })
  }

  const restore = ({ extended }: SheetRecord, isDone: (rule: CSSStyleRule, original: string) => boolean) => {
    for (const [rule, { original, written }] of extended) {
      const changedByPage = rule.selectorText !== written
      if (!changedByPage && !isDone(rule, original)) continue
      if (!changedByPage) rule.selectorText = original
      extended.delete(rule)
    }
  }

  const isInside = (rule: CSSRule, outer: CSSRule): boolean => rule.parentRule !== null && (rule.parentRule === outer || isInside(rule.parentRule, outer))

  const extendScope = (owner: RuleOwner, index: number, scope: CSSScopeRule, record: SheetRecord) => {
    const { start, end, cssRules } = scope
    if (![start ?? '', end ?? ''].map((limit) => namesHeldValue(limit, record)).includes(true)) return
    // The new rule is made from this one's text, which must hold the page's own selectors.
    restore(record, (rule) => isInside(rule, scope))
    const from = start === null ? '' : ` (${withCopiedNames(start)})`
    const to = end === null ? '' : ` to (${withCopiedNames(end)})`
    try {
      owner.insertRule(`@scope${from}${to} {${Array.from(cssRules, (rule) => rule.cssText).join(' ')}}`, index)
      owner.deleteRule(index + 1)
    } catch {
      // A sheet that `replace()` is still loading takes no new rule; its rules are new once it has loaded.
    }
  }

  const extendRules = (owner: RuleOwner, record: SheetRecord) => {
    for (let index = 0; index < owner.cssRules.length; index++) {
      const read = owner.cssRules[index]
      if (read && isScope(read)) extendScope(owner, index, read, record)
      const rule = owner.cssRules[index]
      if (!rule) continue
      if (rule instanceof CSSStyleRule) extendStyleRule(rule, record)
      if (isImport(rule) && rule.styleSheet) extendSheet(rule.styleSheet)
      else if (holdsRules(rule) && rule.cssRules.length) extendRules(rule, record)
    }
  }

  const extendSheet = (sheet: CSSStyleSheet) => {
    const rules = rulesOf(sheet)
    if (!rules) return
    const known = records.get(sheet)
    const record = known ?? { count: -1, last: undefined, named: new Set(), extended: new Map() }
    if (record.count === rules.length && record.last === rules[rules.length - 1]) return
    for (const rule of record.extended.keys()) if (!rule.parentStyleSheet) record.extended.delete(rule)
    extendRules(sheet, record)
    record.count = rules.length
    record.last = rules[rules.length - 1]
    if (known) return
    records.set(sheet, record)
    sheets.add(new WeakRef(sheet))
  }

  const eachKnownSheet = (visit: (sheet: CSSStyleSheet, record: SheetRecord) => void) => {
    for (const ref of sheets) {
      const sheet = ref.deref()
      const record = sheet && records.get(sheet)
      if (record) visit(sheet, record)
      else sheets.delete(ref)
    }
  }

  const extendSheetsOf = (root: StyledRoot) => {
    for (const sheet of [...root.styleSheets, ...root.adoptedStyleSheets]) extendSheet(sheet)
  }

  // A `style` or `link` fires `load` each time its rules are parsed, imports included.
  const readLoaded = ({ target, currentTarget }: Event) => {
    if (!(target instanceof HTMLStyleElement || target instanceof HTMLLinkElement || target instanceof SVGStyleElement)) return
    const record = target.sheet && records.get(target.sheet)
    if (record) record.count = -1
    if (currentTarget instanceof Node && isStyledRoot(currentTarget)) extendSheetsOf(currentTarget)
  }

  const follow = (root: StyledRoot) => {
    const ref = rootRefs.get(root) ?? new WeakRef(root)
    rootRefs.set(root, ref)
    if (following.has(ref)) return ref
    following.add(ref)
    root.addEventListener('load', readLoaded, { capture: true })
    return ref
  }

  const settle = () => {
    settling = false
    const held = new Set([...holders].flatMap((holder) => [...holder.names]))
    const letGo = held.size < names.size
    names = held
    if (letGo) eachKnownSheet((_, record) => { restore(record, (_rule, original) => !valuesNamedIn(original).some(isHeld)) })
    const roots = new Set([...holders].flatMap((holder) => [...holder.roots]))
    for (const ref of following) {
      if (roots.has(ref) && ref.deref()) continue
      ref.deref()?.removeEventListener('load', readLoaded, { capture: true })
      following.delete(ref)
    }
  }

  return {
    hold(development: boolean): NameHold {
      warns ||= development
      const holder = { names: new Set<string>(), roots: new Set<WeakRef<StyledRoot>>() }
      holders.add(holder)
      return {
        update(root, values) {
          if (!isStyledRoot(root)) return
          holder.roots.add(follow(root))
          const added = values.flatMap(writtenIn).filter((name) => !holder.names.has(name))
          const isFirstName = names.size === 0
          const unheld = added.filter((name) => !names.has(name))
          for (const name of added) {
            holder.names.add(name)
            names.add(name)
          }
          eachKnownSheet((sheet, record) => {
            if (isFirstName || unheld.some((name) => record.named.has(name))) record.count = -1
            // Reads a sheet that gained rules too, imported ones included.
            extendSheet(sheet)
          })
          extendSheetsOf(root)
        },
        release() {
          holders.delete(holder)
          if (settling) return
          settling = true
          queueMicrotask(settle)
        },
      }
    },
  }
}

const REGISTRY = Symbol.for('munari.copiedNames')

/** `development` turns on the warning for a stylesheet the page cannot read. */
export function holdNames(development: boolean): NameHold {
  // SAFETY: only this module writes the symbol, and it writes a registry.
  const page = document as Document & { [REGISTRY]?: ReturnType<typeof createRegistry> }
  page[REGISTRY] ??= createRegistry()
  return page[REGISTRY].hold(development)
}
