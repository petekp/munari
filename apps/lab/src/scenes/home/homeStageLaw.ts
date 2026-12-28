// homeStageFrame — the size of the home stage and of the demo frame inside it.
//
// On a wide stage a demo renders DESKTOP_WIDTH wide and is scaled down to the
// stage, which is never taller than the window. On a stage narrower than
// NARROW_STAGE it renders at its real size, in its own phone layout. Scaled from
// 720 px, as every demo but Flight was, 16 px text read as 9 px on a 390 px phone
// and a 44 px button gave a finger 24 px (2026-12-27).
//
// A narrow stage is tall, because a square one cut off Postcard's Lift button and
// most of the Knobs panel. It always leaves PAGE_STRIP of the window to the page:
// Flight scrolls its own board first, so a finger needs a place beside it to
// scroll the page from.

/** The narrowest width a wide stage lays a demo out at. */
export const DESKTOP_WIDTH = 1100
/** A stage narrower than this is phone-sized. */
export const NARROW_STAGE = 560
/** A narrow stage's share of the window, and the height at which each demo still
 *  shows what its instruction asks for. */
const TALL_SHARE = 0.75
const TALL_MIN = 460
/** A stage this narrow in an upright tablet's window was 885 px tall and half
 *  empty (820 × 1180, 2026-12-27). */
const TALL_MAX = 600
/** Two 44 px targets of page. */
const PAGE_STRIP = 88

export interface StageFrame {
  readonly frameWidth: number
  readonly frameHeight: number
  readonly scale: number
  readonly stageHeight: number
}

export function homeStageFrame(width: number, windowHeight: number): StageFrame {
  if (width <= 0) return { frameWidth: 0, frameHeight: 0, scale: 1, stageHeight: 0 }
  if (width < NARROW_STAGE) {
    const stageHeight = Math.round(Math.min(Math.max(windowHeight * TALL_SHARE, TALL_MIN), TALL_MAX, windowHeight - PAGE_STRIP))
    return { frameWidth: width, frameHeight: stageHeight, scale: 1, stageHeight }
  }
  const frameWidth = Math.max(width, DESKTOP_WIDTH)
  const scale = width / frameWidth
  const stageHeight = Math.round(Math.min(width * 0.6, windowHeight))
  return { frameWidth, frameHeight: Math.round(stageHeight / scale), scale, stageHeight }
}
