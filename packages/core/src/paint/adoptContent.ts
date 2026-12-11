// Content adoption — the subtree a DOM texture source rasterizes, parsed
// from markup or adopted as an unparented element.
//
// The law: adoption is one-way, and only an unparented node may cross, so a
// source can never tear a node out of the consumer's page.
//
// Ownership: each capture engine adopts its content here before it builds
// anything; the source owns the adopted node from then on.

/**
 * The subtree a source will rasterize: markup gets parsed, an element gets
 * **adopted**.
 *
 * Markup is the convenient door and stays the common one. Adoption exists
 * because some subtrees cannot survive a round trip through `innerHTML`.
 * A detached tree can contain cloned elements, padding that avoids the
 * border-box clip (platform.md #9), and injected styles. Serializing it would
 * throw away the constructed tree, and parsing it again would create a
 * different tree than the one the consumer measured.
 *
 * **Adoption is one-way, and only an unparented node may cross.**
 * `host.appendChild` MOVES a node — it does not copy it. An element that
 * is still in the consumer's page would be silently torn out of it,
 * mid-frame, with their layout reflowing around the hole and no error
 * anywhere to say why. That is precisely the shape of bug this kernel
 * refuses to leave findable-by-debugging: requiring the node to be
 * parentless makes it unwritable instead. A consumer who wants to capture
 * something they are still displaying passes `node.cloneNode(true)`.
 *
 * Once adopted the node belongs to the source: it is restyled
 * (`pointer-events`, `visibility`), it is relaid out inside the host's box,
 * and `dispose()` removes the host with the subtree still inside it.
 */
export function adoptContent(content: string | HTMLElement): HTMLElement {
  if (content instanceof HTMLElement) {
    if (content.parentNode) {
      throw new Error(
        'munari: createDomTextureSource adopts only an unparented element — ' +
          'the one handed over is still in a tree. Appending it here would MOVE ' +
          'it out of that tree, not copy it. Pass node.cloneNode(true) instead, ' +
          'or remove the node from its parent first if you meant to give it up.',
      )
    }
    return content
  }
  const host = document.createElement('div')
  host.innerHTML = content
  const first = host.firstElementChild
  return first instanceof HTMLElement ? first : host
}
