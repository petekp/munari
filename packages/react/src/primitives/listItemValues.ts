// List item values — the number the page's list-item counter gives each
// item of a list, counted as CSS counts it (cssCounters.ts says how), for
// the copies that leave the list behind: the native element copy and the
// snapDOM list-marker plugin. It is kept out of cssCounters.ts, which the
// copy counter balance loads with every ElementSurface and never walks a list.

import { containsStyle, counterValues, isListItem, LIST } from './cssCounters'

const listItemCounter = (value: string) => counterValues(value).find(([name]) => name === 'list-item')?.[1] ?? null

/** Walks `list`'s counted elements in tree order, nested lists left out. */
function walkList(list: Element, visit: (element: Element, css: CSSStyleDeclaration) => void): void {
  for (const element of list.children) {
    const css = getComputedStyle(element)
    if (css.display === 'none' || containsStyle(css)) continue
    visit(element, css)
    if (!element.matches(LIST)) walkList(element, visit)
  }
}

/** The list-item counter's value at each counted element of `list` on the page, read in one pass (two for a reversed list with no start). */
export function listItemValues(list: Element): Map<Element, number> {
  const reversed = list instanceof HTMLOListElement && list.reversed
  const step = reversed ? -1 : 1
  const stepOf = (css: CSSStyleDeclaration) => listItemCounter(css.counterIncrement) ?? (isListItem(css) ? step : 0)
  let counter = 0
  if (list instanceof HTMLOListElement && list.hasAttribute('start')) counter = list.start - step
  else if (reversed) {
    walkList(list, (_, css) => { counter -= stepOf(css) })
    counter += 1
  }
  const values = new Map<Element, number>()
  walkList(list, (element, css) => {
    counter += stepOf(css)
    counter = listItemCounter(css.counterSet) ?? counter
    if (element instanceof HTMLLIElement && element.hasAttribute('value')) counter = element.value
    values.set(element, counter)
  })
  return values
}

/** The list that numbers `item`, or null where none does. */
export const listOf = (item: Element) => item.parentElement?.closest(LIST) ?? null
