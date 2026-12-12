// Element copy counters — which CSS counters a copy numbers as the page
// does, and the ordinal a copied list item shows.
//
// A counter reaches an element from an ancestor or a preceding sibling, and a
// copy has neither. Content showing such a counter is refused
// (counter-outside); a counter the content starts itself numbers the same in
// the copy (counter-own, probe:element-capture, m2, 2026-12-12).
//
// Ownership: elementCopy.ts collects the counters content shows and resets
// while it copies, and asks here before it finishes.

const COUNTER = /counters?\(\s*([-\w]+)/g

export function counterNames(content: string): string[] {
  return [...content.matchAll(COUNTER)].flatMap(match => match[1] ? [match[1]] : [])
}

/** Counter names in a computed `counter-reset`, `-increment` or `-set` ("a 0 reversed(b) 2" or "none"). */
export function counterNamesIn(value: string): string[] {
  if (value === 'none') return []
  return value.replaceAll(/reversed\(([^)]*)\)/g, '$1').split(/\s+/).filter(word => word !== '' && !/^-?\d/.test(word))
}

/**
 * Does a counter named `name` reach `element` from outside it? A counter
 * an element resets, increments or sets is in scope for its descendants and
 * its following siblings, so one reaches the element from an ancestor or
 * from a preceding sibling of the element or of an ancestor. One that does
 * not is created inside the copy just as on the page.
 */
export function counterFromOutside(element: Element, name: string): boolean {
  const names = (at: Element) => {
    const css = getComputedStyle(at)
    return [css.counterReset, css.counterIncrement, css.counterSet].flatMap(counterNamesIn)
  }
  for (let at: Element | null = element; at; at = at.parentElement) {
    if (at !== element && names(at).includes(name)) return true
    for (let sibling = at.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (names(sibling).includes(name)) return true
    }
  }
  return false
}

// ── list ordinals ────────────────────────────────────────────────────────

/** The ordinal the page's marker shows for `item`, by HTML's list numbering. */
export function listOrdinal(item: HTMLLIElement): number {
  const list = item.parentElement
  if (!(list instanceof HTMLOListElement)) return item.hasAttribute('value') ? item.value : 1
  const items = [...list.children].filter((child): child is HTMLLIElement => child instanceof HTMLLIElement)
  const step = list.reversed ? -1 : 1
  let ordinal = list.hasAttribute('start') ? list.start : list.reversed ? items.length : 1
  for (const [index, entry] of items.entries()) {
    if (index > 0) ordinal += step
    if (entry.hasAttribute('value')) ordinal = entry.value
    if (entry === item) return ordinal
  }
  return 1
}
