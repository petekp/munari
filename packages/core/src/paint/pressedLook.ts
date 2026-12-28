// Pressed look — the `data-active` twins under a captured subtree, heard as a
// paint signal.
//
// The law: a capture follows a press to its end, whatever `live` says. The end
// can come after the input window has closed: Chrome keeps a tap's `:active`
// for about 165 ms after the finger lifts, and INPUT_WINDOW_MS is 150. A card
// that a tap lifted took its last picture with the button pressed and showed
// it until the next input (native, relay and snapDOM, Chrome 159, 2026-12-27).
//
// domTextureSource.ts owns the list of paint signals. The pointer routes own
// when a twin starts and ends.

import { ACTIVE_ATTR } from '../pointer/twins'

/** Calls `onSignal` when an element in `root` gains or loses its pressed look. */
export function listenForPressedLook(root: HTMLElement, onSignal: (change: MutationRecord) => void, signal: AbortSignal): void {
  const observer = new MutationObserver(([first]) => { if (first) onSignal(first) })
  observer.observe(root, { subtree: true, attributeFilter: [ACTIVE_ATTR] })
  signal.addEventListener('abort', () => observer.disconnect(), { once: true })
}
