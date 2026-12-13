// Surface element — the one element an exclusive /gpu Surface adds to the
// page, around its page slot and the dock that parks the capture host
// (surfacePortal.tsx, decisions.md #128).

export const SURFACE_ATTRIBUTE = 'data-gpu-surface-element'

/** The Surface element around `slot`, when the slot has one. */
export function surfaceElementOf(slot: HTMLElement): HTMLElement | null {
  const element = slot.parentElement
  return element?.hasAttribute(SURFACE_ATTRIBUTE) ? element : null
}
