// Custom elements — telling an element whose own code or shadow tree decides
// its picture from a plain one.
//
// The fault, 2026-12-31: a check that read only an open shadow tree's
// stylesheets took a write on `<my-dial data-value>` for one that changes
// nothing, although the element's `attributeChangedCallback` redrew its text.
//
// Ownership: this module answers for one element. unseenAttributes.ts and the
// copy refusals (copyContentKind.ts) decide what the answer means.

/** A custom element, by tag name, `is` or constructor. */
export function isCustomElement(element: Element): boolean {
  return element.localName.includes('-') || element.hasAttribute('is') || isCustomizedBuiltIn(element)
}

export function hasOpenShadowRoot(element: Element): boolean {
  // A form cannot host a shadow tree, and its `shadowRoot` can be a control of that name.
  return element.localName !== 'form' && Boolean(element.shadowRoot)
}

/** A customized built-in made with `createElement(name, { is })` carries no `is` attribute. */
function isCustomizedBuiltIn(element: Element): boolean {
  // The prototype's: a form's `constructor` can be a control named "constructor".
  // SAFETY: getName takes any constructor and returns null for one that defines no custom element.
  return customElements.getName?.(Object.getPrototypeOf(element).constructor as CustomElementConstructor) != null
}
