// Review board — the motion state the page and the scene share.
// The page writes intent (a grab, a drop, a tick of "Resolved"); the scene
// advances each note's pose and the turntable from it every frame. React
// state holds content only, so a drag never re-renders the thread.

import type * as THREE from 'three'
import type { BodyAnchor, Footprint } from './reviewNotesLaw'

/**
 * Where a note is in its life:
 * page → held (dragged, may preview on the body) → dropped → landing →
 * stuck → peeling → returning → page. A drop off the body goes dropped →
 * returning. A note let go before the scene holds it waits in `dropped`, so
 * a quick drop onto the body still lands.
 */
export type NotePhase = 'page' | 'held' | 'dropped' | 'landing' | 'stuck' | 'peeling' | 'returning'

export interface NoteMotion {
  phase: NotePhase
  /** Seconds in the current phase. */
  t: number
  /** Drag offset from the thread slot, canvas px. */
  dx: number
  dy: number
  /** Where the note is (or is going) on the body. */
  anchor: BodyAnchor | null
  /** 0 flat in front of the camera, 1 stuck to the glaze. */
  wrap: number
  peel: number
  /** Opening: stick here once the scene holds the note, after `delay` s. */
  pinAt: BodyAnchor | null
  delay: number
  /** Resolved before it stuck: peel off as soon as it lands. */
  peelOnLanding: boolean
  /** Stacking order on the body: the latest note to land lies on top. */
  layer: number
  /** The free body spot found where the note was let go, kept until it lands.
   *  Its own, so another note held meanwhile cannot move it. */
  dropAt: BodyAnchor | null
  /** The note goes onto the body straight from its thread slot (the opening
   *  pin, or the grip button), so it travels as one sheet and wraps as it
   *  lands. A note let go over the body presses on from the centre instead. */
  wholeSheet: boolean
  /** World positions captured when a return flight starts. */
  from: Float32Array | null
}

export interface Board {
  notes: Map<string, NoteMotion>
  /** `target`: an angle the wheel is being turned to, or null when it runs free. */
  spin: { angle: number; velocity: number; dragging: boolean; target: number | null }
  /** The pointer in canvas px while a note is held. */
  pointer: { x: number; y: number }
  /** The body point under the held note, written by the scene each frame while one is held. */
  hit: BodyAnchor | null
  /** The free body point under canvas point (x, y), found now: a release can
   *  come before the frame that would have written `hit`. Null until the teapot mounts. */
  hitAt: ((x: number, y: number) => BodyAnchor | null) | null
  /** The free body spot nearest the middle of the side facing the viewer. Null until the teapot mounts. */
  frontAt: (() => BodyAnchor | null) | null
  /** The turn, in radians, that moves what stands at client point (x, y) one px
   *  sideways as it faces the viewer. Beside the teapot it is the belly's. Null
   *  until the teapot mounts. */
  turnPerPxAt: ((x: number, y: number) => number) | null
  turntable: THREE.Object3D | null
  hitTargets: THREE.Object3D[]
  /** The glaze the spout and handle hide, where no note may lie. Empty until the teapot mounts. */
  fittings: Footprint[]
  body: THREE.Object3D | null
  /** Client px of content point (x, y) of a stuck note, for browser probes. */
  project: ((id: string, x: number, y: number) => { x: number; y: number } | null) | null
  /** Asks the canvas for a frame. The page calls it after it changes the
   *  board, because the canvas draws only when asked. Null until the teapot mounts. */
  wake: (() => void) | null
  /** Called after each drawn frame has turned the wheel. */
  onWheelTurn: (() => void) | null
}

export function createBoard(): Board {
  return {
    notes: new Map(),
    spin: { angle: -0.35, velocity: 0, dragging: false, target: null },
    pointer: { x: 0, y: 0 },
    hit: null,
    hitAt: null,
    frontAt: null,
    turnPerPxAt: null,
    turntable: null,
    hitTargets: [],
    fittings: [],
    body: null,
    project: null,
    wake: null,
    onWheelTurn: null,
  }
}

export function noteMotion(pinAt: BodyAnchor | null, delay: number): NoteMotion {
  return { phase: 'page', t: 0, dx: 0, dy: 0, anchor: null, wrap: 0, peel: 0, pinAt, delay, peelOnLanding: false, layer: 0, dropAt: null, wholeSheet: false, from: null }
}

/** The layer for a note landing now: above every note already on the body.
 *  Those notes are renumbered 1…n in their stacking order, so the paper lifts
 *  at most one sheet per note on the body, however many drops came before. */
export function nextLayer(board: Board, landing: NoteMotion): number {
  const onBody = [...board.notes.values()]
    .filter(note => note !== landing && (note.phase === 'landing' || note.phase === 'stuck'))
    .sort((a, b) => a.layer - b.layer)
  onBody.forEach((note, i) => { note.layer = i + 1 })
  return onBody.length + 1
}

export function enterPhase(note: NoteMotion, phase: NotePhase): void {
  note.phase = phase
  note.t = 0
}

/** Puts the note back in its thread slot with no motion left over. */
export function settleOnPage(note: NoteMotion): void {
  note.dx = note.dy = 0
  note.wrap = note.peel = 0
  note.from = null
  note.dropAt = null
  note.wholeSheet = false
  note.anchor = null
  note.peelOnLanding = false
  enterPhase(note, 'page')
}
