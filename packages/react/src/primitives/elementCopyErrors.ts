// Element copy errors — how buildElementCopy says it cannot copy an element.
// ElementCopyRefused carries the status code a Surface reports for the
// refusal; ElementCopyUnmeasured means the element has no area yet, and
// callers report it as waiting, not as an error.

import type { SurfaceRefusalCode } from './surface/surfaceStatus'

export type ElementCopyRefusal = Extract<SurfaceRefusalCode, 'unsupported-content' | 'table-part' | 'counter-outside' | 'content-too-large' | 'no-single-box'>

/** The element cannot be copied as the page shows it; `code` says why. */
export class ElementCopyRefused extends Error {
  constructor(readonly code: ElementCopyRefusal, message: string) {
    super(message)
    this.name = 'ElementCopyRefused'
  }
}

/** The element has no area yet. */
export class ElementCopyUnmeasured extends Error {}
