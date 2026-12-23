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
// Chrome 159, 2026-12-13). 3.11.1 still needs it: without the plugin
// fixture/list differs on 71 px at DPR 1 and 191 px at DPR 2 (M2, Chrome 159,
// 2026-12-23).
//
// The law: each copied list item gets `counter-set: list-item N`, where N is
// the value the page's list-item counter holds at the original, counted as
// CSS counts it (cssCounters.ts), once per list and capture.
//
// The limits: only the list-item counter of `<li>` elements is restored. A
// named counter that reaches the subtree from outside still restarts in the
// copy.
//
// Ownership: snapdom.ts installs the plugin. Every write lands on the
// detached clone.

import type { SnapdomPlugin } from '@zumer/snapdom'
import { listItemValues, listOf } from './primitives/listItemValues'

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
    const values = new Map<Element, Map<Element, number>>()
    for (const [index, item] of items.entries()) {
      const list = listOf(item)
      const copy = copies[index]
      if (!list || root.contains(list) || !(copy instanceof HTMLElement)) continue
      let inList = values.get(list)
      if (!inList) values.set(list, inList = listItemValues(list))
      const value = inList.get(item)
      if (value !== undefined) copy.style.setProperty('counter-set', `list-item ${value}`)
    }
  },
}
