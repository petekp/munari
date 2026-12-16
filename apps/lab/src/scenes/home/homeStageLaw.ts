// homeStageFrame — the size of the home stage and of the demo frame inside it.
//
// A demo laid out for a desktop window renders at a fixed width and is scaled
// down to the stage: DESKTOP_WIDTH on wide screens, PHONE_WIDTH on a stage
// narrower than NARROW_STAGE so its text stays legible. A demo with its own
// phone layout renders at the stage's width instead: scaled from 720 px, Flight
// drew its two desktop columns at half size on a 390 px phone, and its stacked
// phone layout never applied (2026-12-16). The stage is never taller than the
// window; the frame takes the stage's height at the frame's scale.

/** The narrowest width a desktop-composed demo keeps its composition at. */
export const DESKTOP_WIDTH = 1100
/** The width a phone-sized stage scales a desktop-composed demo down from. */
export const PHONE_WIDTH = 720
/** A stage narrower than this is phone-sized. */
export const NARROW_STAGE = 560

export interface StageFrame {
  readonly frameWidth: number
  readonly frameHeight: number
  readonly scale: number
  readonly stageHeight: number
}

export function homeStageFrame(width: number, windowHeight: number, phoneLayout: boolean): StageFrame {
  if (width <= 0) return { frameWidth: 0, frameHeight: 0, scale: 1, stageHeight: 0 }
  const narrow = width < NARROW_STAGE
  const frameWidth = narrow && phoneLayout ? width : Math.max(width, narrow ? PHONE_WIDTH : DESKTOP_WIDTH)
  const scale = width / frameWidth
  const stageHeight = Math.round(Math.min(width * (narrow ? 1 : 0.6), windowHeight))
  return { frameWidth, frameHeight: Math.round(stageHeight / scale), scale, stageHeight }
}
