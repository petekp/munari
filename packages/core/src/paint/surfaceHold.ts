// Surface hold — what a binding holds on the page while the scene shows a
// Surface's content: the page slot as content, and the Surface element
// around the slot and the dock as a box, always together.
//
// The law: the slot takes the full hold (setPageHeld) and the Surface element
// a box hold (setPageBoxHeld), which hides the element's own paint, and with
// the layout its box (display: contents), and writes nothing a descendant
// cannot undo. Parked content sets its own visibility (parking.ts), so the
// hidden box does not hide the host in the dock, which shows the scene's
// content and takes its input. The slot is held first, so its hold blurs
// focused content before the box hides it, and released last, so the focus
// it gives back lands on content that shows again.
//
// The faults: with the dock beside the slot instead of inside the Surface's
// element, `:nth-child` counted the dock, and striped rows after a Surface
// took the wrong stripe at every handoff: 10,964 px at DPR 1 and 42,670 px at
// DPR 2 (gate:handoff-fidelity fixture/gpu/rows, M2, 2026-12-12). Holding
// the element as content would make the dock's host inert. Each binding held
// the pair by hand, found the Surface element two different ways, and could
// hold one half (decisions.md #128).
//
// Ownership: the /gpu hold (surfaceDomHold.ts, surfaceResources.ts) and the
// root binding's PageBinding hold here; pageHold.ts owns the records.

import { setPageBoxHeld, setPageHeld, type PageHoldOptions, type PageHoldOwner } from './pageHold'

/**
 * Hold or release what a Surface shows in place of (`page`: its page slot,
 * or an ElementSurface's element) and the Surface element around it (`box`,
 * when it has one) for `owner`. `hideLayout` takes both out of the
 * parent's layout; `stopMotion` stops the motion in `page` alone.
 */
export function setSurfaceHeld(page: HTMLElement, box: HTMLElement | null, owner: PageHoldOwner, held: boolean, options: PageHoldOptions = {}): void {
  if (held) {
    setPageHeld(page, owner, true, options)
    if (box) setPageBoxHeld(box, owner, true, options.hideLayout)
    return
  }
  if (box) setPageBoxHeld(box, owner, false)
  setPageHeld(page, owner, false)
}
