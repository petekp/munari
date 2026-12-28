// A phone's window, held upright or sideways — its limits, and the media query
// made of them. The Knobs panel lays itself out by the same limits (knobsDock.ts).

/** A phone held upright is narrower than this, and one held sideways is wider
 *  than it and no taller than SIDEWAYS_MAX_H. */
export const UPRIGHT_BELOW_W = 560
export const SIDEWAYS_MAX_H = 480

export const PHONE = `((width < ${UPRIGHT_BELOW_W}px) or (height <= ${SIDEWAYS_MAX_H}px)) and (pointer: coarse)`
