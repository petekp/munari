// Element copy contract — what a binding needs to know about the kept copy
// of a page element before it loads the copy code, which it imports on the
// first capture: the size limit its status messages name, and the content
// a copy leaves out, and the copy's shape.

import { PARKED_HOST_ATTRIBUTE, type MotionPoses } from '@munari/core'
import type { CopyLooks, FocusLook } from './elementCopyFocusLook'
import type { ScrollOffsets } from './retainedMove'
import type { SurfaceContentBox } from './surface/surfaceContentBoxes'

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

export interface ElementCopy {
  /** The copy's root, placed for a store of `size`. */
  readonly root: HTMLElement
  /** The store's CSS size: the element's box and the margin its phase needs. */
  readonly size: readonly [number, number]
  /**
   * The element's border box inside the store, CSS px. A store drawn with
   * its top left at the element's rect moved by `paintShift`, less (x, y),
   * starts on a device pixel, so the copy's text lands where the page's does.
   */
  readonly box: SurfaceContentBox
  /** How far from its client rect the page paints the box, CSS px: nonzero where a layer rounds it to a device pixel (platform.md #51). */
  readonly paintShift: readonly [number, number]
  readonly scrolls: ScrollOffsets
  /** Each node's declarations, per pseudo-element; recorded only while something is focused, or with `recordLooks`. */
  readonly looks: CopyLooks
  /** Each animation's current time when the build began reading the page: the poses of the motion it copied. */
  readonly motion: MotionPoses
}

export interface ElementCopyOptions {
  /** Subtrees left out of the copy. */
  readonly exclude?: string
  /**
   * Focus taken off the element since the look was read: each value focus
   * changed is written back wherever the node still has its blurred value.
   */
  readonly focusLook?: FocusLook | null
  /**
   * Record the copy's looks even with nothing focused. They are recorded
   * whenever something is, since only then can a hold take focus off it.
   */
  readonly recordLooks?: boolean
  /** Aborting rejects the build with the signal's reason. */
  readonly signal?: AbortSignal
  /** Called each time the page changed between two slices and the build starts over. */
  readonly onRestart?: () => void
}
