// Native appearance — whether the browser draws a form control in its own look.
//
// The law: a browser drops that look once the control has a border or a
// background of its own, so a highlight drawn as a background would change the
// whole control. The capture path decides whether it can paint the selection
// separately without touching that border.
//
// Ownership: this module only answers. The code that draws a selection on a
// copy decides (surfaceFieldSelection.ts, snapdomSelection.ts).

import { withPrivateElement } from '@munari/core'

const AUTHORED_PROPERTIES = ['background-color', 'background-image', 'border-style', 'border-width', 'border-color']

export function hasNativeAppearance(element: HTMLElement, view: Window): boolean {
  const style = view.getComputedStyle(element)
  if (style.appearance === 'none') return false
  const doc = element.ownerDocument
  const plain = doc.createElement(element.localName)
  if (element instanceof HTMLInputElement) plain.setAttribute('type', element.type)
  plain.style.colorScheme = style.colorScheme
  return withPrivateElement(plain, () => {
    const base = view.getComputedStyle(plain)
    return AUTHORED_PROPERTIES.every((property) => base.getPropertyValue(property) === style.getPropertyValue(property))
  })
}
