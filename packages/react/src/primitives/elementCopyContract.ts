// Element copy contract — what a binding needs to know about the kept copy
// of a page element before it loads the copy code, which it imports on the
// first capture: the size limit its status messages name, and the content
// a copy leaves out.

import { PARKED_HOST_ATTRIBUTE } from '@munari/core'

/**
 * The most elements a copy holds. It bounds how long a copy takes to
 * appear. A copy builds at up to 0.512 ms per element (cms-128: 1,665
 * elements in 746–853 ms over three runs, m2 headless Chrome, 2026-12-12),
 * so this many take at most about 0.97 s across frames, under the 1 s a
 * capture request waits for its frame (decisions.md #77, #123).
 */
export const ELEMENT_COPY_LIMIT = 1900

/**
 * Another capture's canvas, a consumer's canvas, or an engine's parked
 * host: a whole-page root contains them, but input and mutation there are
 * another Surface's business, and a copy of them would copy a Surface's own
 * live content back into itself.
 */
export const FOREIGN_CAPTURE_SELECTOR = `[data-api-capture],[data-api-capture-consumer],[${PARKED_HOST_ATTRIBUTE}]`
