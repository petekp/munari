// DOM paint receipt — what one completed capture holds, as every consumer sees it.
//
// Its own module so the source that issues it and the consumers that read it
// share one definition (domTextureSource.ts issues it).

import type { SurfaceAnchorReading } from '../mapping/surfaceAnchors'
import type { FrameId } from './frameSource'

export interface DomPaintReceipt {
  readonly frame: FrameId
  readonly paintedSize: readonly [number, number]
  /**
   * Every `data-munari-anchor` box, measured when this paint read the DOM,
   * in this paint's uv space (`measureSurfaceAnchors`), or why there is no
   * set: `unmeasured` when this paint could not place the boxes, `invalid`
   * when the content yields none. Pair the boxes with this receipt's
   * `paintedSize`, never another's.
   */
  readonly anchors: SurfaceAnchorReading
  readonly storeSize: readonly [number, number]
  /**
   * The texels of the store the box covers, centred in it. The rest is the
   * pad (`DomTextureSource.setPad`), and the box starts half the
   * difference in from each edge.
   */
  readonly boxStore: readonly [number, number]
  /**
   * Change signals that landed while this raster was being made.
   *
   * Zero on a synchronous engine, where the browser rasterizes inside the
   * frame that asked. An asynchronous engine takes milliseconds to answer,
   * and anything the subtree did in that window is not in these pixels —
   * so a consumer blending a capture against live DOM can see how stale
   * the capture already was when it landed, rather than inferring it from
   * wall-clock time that says nothing about whether anything moved.
   */
  readonly changesDuringPaint: number
  /**
   * Which read of the DOM these pixels hold, counted per source from 1.
   *
   * Not the generation. A generation is assigned when a paint COMPLETES, and
   * a re-report of carried pixels at a new store size is a generation too, so
   * a higher generation does not mean newer content. On an asynchronous
   * engine a capture reads the DOM when it starts and publishes tens of
   * milliseconds later: measured 2026-09-13, a capture started 23-46 ms
   * before a Surface froze its content published after the freeze, with the
   * generation the lift was waiting for (decisions.md #65).
   */
  readonly read: number
  /**
   * The document timeline's time when that read began, or null where none
   * runs. A consumer that shows this capture beside the live content rewinds
   * the content's animations by the difference (decisions.md #66).
   */
  readonly readAt: number | null
}
