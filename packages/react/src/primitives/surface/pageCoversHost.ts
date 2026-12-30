// Page cover of a lifted host — whether page content takes the pointer from a
// Surface's native rig at a client point (decisions.md #145).
//
// The law: a host cannot leave the stacking context its slot makes, so a later
// slot's content can stand above it. The renderer canvas, once it takes pointer
// events, stands above both. Page content above the canvas keeps the pointer,
// and a point the host does not reach has nothing to give up.
//
// Ownership: this module reads the page's hit order for both bindings. Each
// native route decides what to do with the answer.

import { rendererCanvasOf } from '@munari/core'

/**
 * Does page content under `canvas` cover `host` at client point (x, y)?
 * Content that `leaves` accepts does not count: its own route parks it.
 */
export function pageCoversHost(
  canvas: HTMLCanvasElement, host: HTMLElement, x: number, y: number, leaves?: (element: Element) => boolean,
): boolean {
  const standing = canvas.style.pointerEvents
  canvas.style.pointerEvents = 'auto'
  const [first, second, ...below] = canvas.ownerDocument.elementsFromPoint(x, y)
    .filter((element) => element === canvas || rendererCanvasOf(element) !== canvas)
  canvas.style.pointerEvents = standing
  if (first !== canvas || !second || host.contains(second) || leaves?.(second)) return false
  return below.some((element) => host.contains(element))
}
