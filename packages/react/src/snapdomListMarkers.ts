// List markers numbered from outside, put back into a snapDOM capture.
//
// snapDOM copies the captured subtree into an SVG image, where nothing before
// it exists. A list item whose list lies outside the subtree then numbers
// from 1: a Surface wrapping the second item of an `<ol>` drew "1." where the
// page drew "2." (gate:handoff-fidelity fixture/list, snapDOM, 70 px at DPR 1
// and 231 px at DPR 2, M2, Chrome 159, 2026-12-12). The native engine draws
// the element in place and needs none of this.
//
// snapDOM 3.10.1 numbers a captured `<li>` itself, but only when that item is
// the capture root and its parent is the list. A Surface's capture root is its
// parking frame, so the item is a descendant. On 3.10.1 without this plugin
// the same handoffs still differ on 70 px at DPR 1 and 229 px at DPR 2 (M2,
// Chrome 159, 2026-12-13).
//
// The law: each copied list item gets `counter-set: list-item N`, where N is
// the value the page's list-item counter holds at the original. No API reads
// a counter's value, so N is counted here the way CSS counts it: in tree order
// through the list, every list-item box steps by 1 (by -1 in a reversed list)
// or by its own `counter-increment`, and `counter-set` or a `value`
// attribute sets it. Content under `display: none` counts nothing, and
// neither does content under `contain: style`, whose counters stay inside it.
//
// The limits: only the list-item counter of `<li>` elements is restored. A
// named counter that reaches the subtree from outside still restarts in the
// copy.
//
// Ownership: snapdom.ts installs the plugin. Every write lands on the
// detached clone.

import type { SnapdomPlugin } from '@zumer/snapdom'

const LIST = 'ol, ul, menu'
const LIST_ITEM_STEP = /(?:^|\s)list-item\s+(-?\d+)/

function containsStyle(css: CSSStyleDeclaration): boolean {
  return /\b(style|content|strict)\b/.test(css.contain)
}

/** Walks `list`'s counted elements in tree order, stopping when `visit` returns true. */
function walkList(list: Element, visit: (element: Element, css: CSSStyleDeclaration) => boolean): void {
  const descend = (parent: Element): boolean => {
    for (const element of parent.children) {
      const css = getComputedStyle(element)
      if (css.display === 'none' || containsStyle(css)) continue
      if (visit(element, css)) return true
      if (!element.matches(LIST) && descend(element)) return true
    }
    return false
  }
  descend(list)
}

/** The list-item counter's value at `item` on the page, or null where no list owns it. */
export function listItemValue(item: Element): number | null {
  const list = item.parentElement?.closest(LIST)
  if (!list) return null
  const reversed = list instanceof HTMLOListElement && list.reversed
  const step = reversed ? -1 : 1
  const start = list instanceof HTMLOListElement && list.hasAttribute('start') ? list.start : null
  const stepOf = (css: CSSStyleDeclaration) => {
    const explicit = LIST_ITEM_STEP.exec(css.counterIncrement)
    if (explicit) return Number(explicit[1])
    return css.display.split(' ').includes('list-item') ? step : 0
  }
  let counter = start === null ? 0 : start - step
  if (reversed && start === null) {
    let items = 0
    walkList(list, (_, css) => {
      items -= stepOf(css)
      return false
    })
    counter = items + 1
  }
  let found: number | null = null
  walkList(list, (element, css) => {
    counter += stepOf(css)
    const set = LIST_ITEM_STEP.exec(css.counterSet)
    if (set) counter = Number(set[1])
    if (element instanceof HTMLLIElement && element.hasAttribute('value')) counter = element.value
    if (element !== item) return false
    found = counter
    return true
  })
  return found
}

function itemsOf(root: Element): Element[] {
  return [...(root.matches('li') ? [root] : []), ...root.querySelectorAll('li')]
}

export const listMarkerPlugin: SnapdomPlugin = {
  name: 'munari-list-markers',
  pure: true,
  afterClone(context) {
    const root = context.element
    const clone = context.clone
    if (!(clone instanceof Element)) return
    const items = itemsOf(root)
    const copies = itemsOf(clone)
    if (copies.length !== items.length) return
    for (const [index, item] of items.entries()) {
      const list = item.parentElement?.closest(LIST)
      const copy = copies[index]
      if (!list || root.contains(list) || !(copy instanceof HTMLElement)) continue
      const value = listItemValue(item)
      if (value !== null) copy.style.setProperty('counter-set', `list-item ${value}`)
    }
  },
}
