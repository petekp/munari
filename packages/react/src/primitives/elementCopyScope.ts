// Element copy scope — which of an element's nodes its kept copy holds.
//
// A copy leaves out what no copy can read and what the caller excludes, and
// counts only what it holds against ELEMENT_COPY_LIMIT. elementCopy.ts owns
// how each held node is copied.

import { FOREIGN_CAPTURE_SELECTOR } from './elementCopyContract'

const OMIT = `head,script,style,link,meta,title,${FOREIGN_CAPTURE_SELECTOR}`

/** A subtree the copy leaves out: one no copy reads, or one the caller excludes. */
export function omitted(node: Element, exclude: string | undefined): boolean {
  return node.matches(OMIT) || Boolean(exclude && node.matches(exclude))
}

/**
 * The elements a copy of `element` would hold, counted up to `limit` + 1.
 * Subtrees the copy leaves out are not counted: they take no time to build,
 * and a document capture that excludes a large preview would otherwise be
 * refused for elements it never copies (issue #240).
 */
export function copiedElements(element: HTMLElement, exclude: string | undefined, limit: number): number {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT, {
    acceptNode: node => node instanceof Element && omitted(node, exclude) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  })
  let count = 1
  while (count <= limit && walker.nextNode()) count++
  return count
}
