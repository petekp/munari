// One window's flight takeoff — the measurements a flight carries from press to landing.

import type { FrameId, FrameSource, PresentationRequirement } from '@petepetrash/munari/advanced'
import { type GenieParams } from './genieLaw'

export interface GenieFlight {
  /** Window size, and its centre as an offset from the desk's centre. The
   *  windows are placed against the desk's centre, so each frame adds the
   *  desk's live centre and maps that client point into the canvas's scene
   *  from the canvas's own rect, and a page scrolled mid-flight carries the
   *  sheet with it. */
  w: number
  h: number
  fromDeskX: number
  fromDeskY: number
  /** The law's params, dock mouth already window-local. */
  params: GenieParams
  /** Untransformed half-height of the visible SVG mark, in CSS pixels. */
  markHalf: number
  duration: number
  /** Where the window ends and its shade begins, as a fraction of the
   *  capture root: (windowW / rootW, windowH / rootH). Measured off the
   *  live boxes at press time like everything else here, so the drop is
   *  never a number this file knows — and (1, 1) for a window with no
   *  shade at all, which switches the shader's fade off by arithmetic
   *  rather than by a branch. */
  shade: [number, number]
  /** Present only for the one window whose pixels come from the shared film source. */
  film?: {
    source: FrameSource
    required: FrameId
    token: number
    presentation: PresentationRequirement
    /** Bottom corner radius in source CSS pixels. */
    radius: number
  }
}
