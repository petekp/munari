// Stress focus keys — the synthetic key sender and the reads of document focus.
// Owns dispatching a keydown on the focused element, naming the group the
// document currently shows as focused, and waiting for focus to reach a group.

import { DIAL_ID, DIAL_LABEL, GROUP_ATTRIBUTE, SETTLE_LIMIT_MS, type Rig } from './stressFocusModel'

interface KeyOptions {
  readonly shift?: boolean
}

export function press(key: string, { shift = false }: KeyOptions = {}): void {
  const target = document.activeElement ?? document.body
  target.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: shift, bubbles: true, cancelable: true, composed: true }))
}

export function activeGroup(): string | null {
  const active = document.activeElement
  if (!(active instanceof HTMLElement)) return null
  const owner = active.closest(`[${GROUP_ATTRIBUTE}]`) ?? active.querySelector(`[${GROUP_ATTRIBUTE}]`)
  if (owner) return owner.getAttribute(GROUP_ATTRIBUTE)
  return active.getAttribute('role') === 'slider' && active.getAttribute('aria-label') === DIAL_LABEL ? DIAL_ID : null
}

export const stepIn = (ring: readonly string[], from: string, sign: 1 | -1): string => {
  const at = ring.indexOf(from)
  return ring[(at + sign + ring.length) % ring.length] ?? from
}

export async function startAt(rig: Rig, groupId: string): Promise<boolean> {
  const { ctx, log } = rig
  const focused = await ctx.until(() => (log.focusUnit?.(groupId) ?? false) || activeGroup() === groupId, SETTLE_LIMIT_MS)
  await ctx.frames(1)
  return focused && activeGroup() === groupId
}
