// CSS counters — how the page numbers its counters, read back by script,
// for every copy that leaves the page's counters behind: the native element
// copy, the snapDOM list-marker plugin and the copy counter balance.
//
// The law: no API reads a counter's value, so each is counted here the way
// CSS counts it. A counter reaches an element from an ancestor or a
// preceding sibling, and a copy has neither. Content showing a named counter
// that comes from outside is refused (counter-outside); a counter the
// content starts itself numbers the same in the copy (counter-own,
// probe:element-capture, m2, 2026-12-12). A copied list item gets the value
// the page's list-item counter holds at it: in tree order through its list,
// every list-item box steps by 1 (by -1 in a reversed list) or by its own
// `counter-increment`, and `counter-set` or a `value` attribute sets it.
// Content under `display: none` counts nothing, and neither does content
// under style containment, whose counters stay inside it.

//
// Ownership: elementCopy.ts, snapdomListMarkers.ts and copyCounterBalance.ts
// read counters here, and list items' numbers in listItemValues.ts; each
// writes its own copy.

import { containmentOf } from './containment'

export const LIST = 'ol, ul, menu'

const COUNTER = /counters?\(\s*([-\w]+)/g

/** Whether counters in the element stay inside it, under style containment. */
export const containsStyle = (css: CSSStyleDeclaration) => containmentOf(css).style

export const isListItem = (css: CSSStyleDeclaration) => css.display.split(' ').includes('list-item')

/** The counters `content` shows, by name. */
export function counterNames(content: string): string[] {
  return [...content.matchAll(COUNTER)].flatMap(match => match[1] ? [match[1]] : [])
}

/** Each counter in a computed `counter-reset`, `-increment` or `-set` ("a 0 reversed(b) 2" or "none"), with its value when one is written. */
export function counterValues(value: string): Array<readonly [string, number | null]> {
  if (value === 'none') return []
  const words = value.replaceAll(/reversed\(([^)]*)\)/g, '$1').split(/\s+/).filter(word => word !== '')
  const values: Array<readonly [string, number | null]> = []
  for (const [index, word] of words.entries()) {
    if (/^-?\d/.test(word)) continue
    const next = words[index + 1]
    values.push([word, next !== undefined && /^-?\d/.test(next) ? Number(next) : null])
  }
  return values
}

export const counterNamesIn = (value: string) => counterValues(value).map(([name]) => name)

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
