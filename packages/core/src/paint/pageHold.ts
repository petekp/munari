// Page hold — what a binding writes on page content while the scene draws
// it instead, marked so that a copy of an enclosing element can read the
// page as the reader sees it without the hold.
//
// The law: a hold hides the content (visibility, and display when the
// layout reflows around it), makes it inert and removes it from the
// accessibility tree, and names what it hid in HELD_PAGE_ATTRIBUTE. Lifting
// holds restores exactly those properties for one synchronous read, so no
// frame sees them lifted.
//
// The fault: a copy of an element containing a held element showed that
// element hidden, missing the page by 10,560 to 43,552 px at DPR 1 and 2
// (probe:element-capture, nested-outer with the inner element held,
// 2026-12-12).
//
// Ownership: the root binding's page slot (SurfacePageBinding.tsx) and the
// /gpu page slot (surfaceDom.ts) hold through setPageHeld; elementCopy.ts
// lifts holds while it reads.

export const HELD_PAGE_ATTRIBUTE = 'data-munari-held'

/** Hold or release `element`. `hideLayout` also takes it out of layout (display: none). */
export function setPageHeld(element: HTMLElement, held: boolean, hideLayout = false): void {
  element.style.visibility = held ? 'hidden' : ''
  element.style.display = held && hideLayout ? 'none' : ''
  element.inert = held
  if (held) {
    element.setAttribute('aria-hidden', 'true')
    element.setAttribute(HELD_PAGE_ATTRIBUTE, hideLayout ? 'layout' : 'paint')
  } else {
    element.removeAttribute('aria-hidden')
    element.removeAttribute(HELD_PAGE_ATTRIBUTE)
  }
}

/** Run `read` with every hold on `root` and inside it lifted, and put them back before returning. */
export function withPageHoldsLifted<T>(root: Element, read: () => T): T {
  const held: HTMLElement[] = []
  if (root instanceof HTMLElement && root.hasAttribute(HELD_PAGE_ATTRIBUTE)) held.push(root)
  for (const element of root.querySelectorAll<HTMLElement>(`[${HELD_PAGE_ATTRIBUTE}]`)) held.push(element)
  if (!held.length) return read()
  for (const element of held) {
    element.style.visibility = ''
    element.style.display = ''
  }
  try {
    return read()
  } finally {
    for (const element of held) {
      element.style.visibility = 'hidden'
      if (element.getAttribute(HELD_PAGE_ATTRIBUTE) === 'layout') element.style.display = 'none'
    }
  }
}
