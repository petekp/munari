// Panel gestures — the live bags the panel's DOM controls and the scene
// share for the carry, the resize and the commands the scene lends.
//
// A forwarded event's coordinates live on the panel, which is the very
// thing these gestures move or resize. So the DOM control decides that a
// gesture starts, and the scene measures it from the real screen pointer.

export interface PanelDrag {
  active: boolean
  /** The armed pointer, or null while no carry is in progress. */
  pointerId: number | null
}

/** Live bag for the carry gesture. The DOM handle owns the DECISION (its
 *  forwarded pointerdown arms this); the scene owns the GEOMETRY (the
 *  real screen pointer moves the slab, and the real document pointerup
 *  disarms it). Split that way because the forwarded stream's
 *  coordinates live on the panel — the very thing the gesture moves. */
export const panelDrag: PanelDrag = { active: false, pointerId: null }

export function endPanelDrag() {
  panelDrag.active = false
  panelDrag.pointerId = null
}

/** Live bag for the resize gesture, split the same way and for the same
 *  reason: the corner grip is captured DOM, and its coordinates live on
 *  the panel whose width the gesture is changing. The grip arms this and
 *  records the width it started from; `startX` is left NaN, and the
 *  scene seeds it from the trusted press, or failing that the first real
 *  screen move, before applying `resizeWidth`. */
export interface PanelResize {
  active: boolean
  /** The armed pointer, or null while no resize is in progress. */
  pointerId: number | null
  /** NaN until the scene seeds it from the screen pointer. */
  startX: number
  startW: number
}

export const panelResize: PanelResize = {
  active: false,
  pointerId: null,
  startX: Number.NaN,
  startW: 0,
}

export function endPanelResize() {
  panelResize.active = false
  panelResize.pointerId = null
  panelResize.startX = Number.NaN
  panelResize.startW = 0
}

/** Every command the scene lends to the DOM. Null means the scene is not
 *  mounted, which a control inside the root has to be able to see. */
export interface PanelCommands {
  resizeTo: ((width: number) => void) | null
  moveBy: ((dx: number, dy: number) => void) | null
  restore: (() => void) | null
  revealAnchor: ((key: string) => void) | null
}

/** Scene commands invoked by controls inside the captured DOM root. */
export const panelCommands: PanelCommands = {
  resizeTo: null,
  moveBy: null,
  restore: null,
  revealAnchor: null,
}
