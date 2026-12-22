// User select — whether a person can select an element's text.

/** `user-select` as the browser reports it. Safari has only the prefixed name. */
export function userSelectOf(element: Element): string {
  const { userSelect, webkitUserSelect } = getComputedStyle(element)
  return userSelect || webkitUserSelect
}

/** Firefox reports `auto` for the children of unselectable content, so the parents decide it. */
export function isSelectable(element: Element, known = new Map<Element, boolean>()): boolean {
  const answer = known.get(element)
  if (answer !== undefined) return answer
  const own = userSelectOf(element)
  const { parentElement } = element
  const selectable = own === 'auto' ? !parentElement || isSelectable(parentElement, known) : own !== 'none'
  known.set(element, selectable)
  return selectable
}
