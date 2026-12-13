// Copy pseudo-element rules — dropped from snapDOM's clone, which rebuilds them.
//
// An element copy carries its pseudo-element rules in a `<style>` of its own
// (elementCopy.ts). snapDOM rebuilds pseudo-elements from the live copy's
// computed styles: `::before`, `::after` and `::first-letter` as spans,
// `::first-line` and `::marker` as scoped rules. A kept `<style>` painted
// them a second time: the letter after the rebuilt drop cap became a second
// drop cap, and first-line-letter differed on 6,149 px at DPR 1 and 19,534 px
// at DPR 2 (probe:element-capture, snapDOM 3.10.0, m2, 2026-12-12).
//
// Ownership: elementCopy.ts writes the rules; snapdom.ts installs this plugin.

import type { SnapdomPlugin } from '@zumer/snapdom'
import { COPY_PSEUDO_RULES } from './primitives/elementCopyStyle'

export const copyPseudoRulesPlugin: SnapdomPlugin = {
  name: 'munari-copy-pseudo-rules',
  pure: true,
  afterClone(context) {
    const clone = context.clone
    if (!(clone instanceof Element)) return
    for (const sheet of clone.querySelectorAll(`style[${COPY_PSEUDO_RULES}]`)) sheet.remove()
  },
}
