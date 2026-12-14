// Generated content — the ::before and ::after boxes an element draws, for
// every reader that walks the page's pseudo-elements: the element copy, the
// copy counter balance, and snapDOM's input regions and font scan.
//
// A ::before or ::after box exists only while its computed `content` is
// neither `none` nor `normal`; the others exist with the element.

/** Whether a computed `content` value generates a box. */
export const generatesContent = (content: string) => content !== '' && content !== 'none' && content !== 'normal'

/** The computed style of each ::before and ::after that `element` draws. */
export function generatedPseudos(element: Element, view: Window = window): CSSStyleDeclaration[] {
  const drawn: CSSStyleDeclaration[] = []
  for (const pseudo of ['::before', '::after']) {
    const generated = view.getComputedStyle(element, pseudo)
    if (generatesContent(generated.content)) drawn.push(generated)
  }
  return drawn
}
