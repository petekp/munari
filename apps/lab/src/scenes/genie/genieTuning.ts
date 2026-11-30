// The genie scene's tuning surface — the values a hand wants to drag
// while judging the marks, and the machinery that applies them live.
//
// Two kinds of application, because the scene has two kinds of number:
//
//   CSS custom properties. Stroke and opacity are read by genie.css
//   through var() with defaults equal to the committed values, so an
//   untouched panel changes nothing and the stylesheet stays the
//   single source of truth for what ships.
//
//   Live reads. Speed and size belong to the bounce simulation
//   (genieBounce.ts), which reads this bag on every frame — no push,
//   no CSSOM, nothing to desynchronise.
//
// Writes go straight into live objects; nothing re-renders the scene
// (the GlassTweaks doctrine).

export interface GenieKnobValues {
  /** Cruising speed of every mark, px/s. */
  markSpeed: number
  /** Multiplies each mark's drawn size. */
  markScale: number
  /** Multiplies each mark's collision silhouette, on top of markScale.
   *  1 = the silhouette IS the drawn figure (the triangle collides on
   *  its slants, not on a box); smaller lets figures overlap before
   *  bouncing, larger keeps them apart. */
  markBounds: number
  /** Stroke weight, px on screen. */
  markStroke: number
  /** One opacity for every mark. */
  markOpacity: number
  /** Flight loop radius, px. Signed: the side the circle sits on. */
  loopRadius: number
}

export const genieTuning: GenieKnobValues = {
  markSpeed: 32,
  markScale: 1.55,
  markBounds: 1,
  markStroke: 1.75,
  markOpacity: 0.55,
  loopRadius: 52,
}

/** Push every knob into the live page. Cheap enough to call per input. */
export function applyGenieKnobs(k: GenieKnobValues = genieTuning): void {
  const root = document.documentElement.style
  root.setProperty('--gen-mark-stroke', `${k.markStroke}px`)
  root.setProperty('--gen-mark-opacity', String(k.markOpacity))
  // markSpeed, markScale, and markBounds are read live by the
  // simulation each frame.
}

/** The paste-ready record of a tuning session. */
export function dumpGenieKnobs(): string {
  return JSON.stringify({ genieTuning }, null, 2)
}

export interface GenieKnobDef {
  key: keyof GenieKnobValues
  label: string
  min: number
  max: number
  step: number
}

export const GENIE_KNOB_GROUPS: { title: string; knobs: GenieKnobDef[] }[] = [
  {
    title: 'marks',
    knobs: [
      { key: 'markSpeed', label: 'speed px/s', min: 4, max: 120, step: 2 },
      { key: 'markScale', label: 'size', min: 0.5, max: 2, step: 0.05 },
      { key: 'markBounds', label: 'bounds', min: 0.5, max: 2, step: 0.05 },
      { key: 'markStroke', label: 'stroke px', min: 0.5, max: 4, step: 0.25 },
      { key: 'markOpacity', label: 'opacity', min: 0.1, max: 1, step: 0.05 },
    ],
  },
  {
    title: 'flight',
    knobs: [{ key: 'loopRadius', label: 'loop radius', min: -120, max: 120, step: 2 }],
  },
]

// Subdivision is vertical-heavy: the funnel's curvature lives almost
// entirely in y, and a flat sheet renders identically at any tessellation
// so the rest cost is zero.
export const GRID_X = 24
export const GRID_Y = 96
export const MINIMIZE_S = 0.62
export const RESTORE_S = 0.52
export const SLOW = 6
// The sheet's grabbable band, as a fraction of its height — the titlebar
// plus a little grace. Content below it keeps taking clicks mid-flight.
export const TITLEBAR_V = 0.13
// A press becomes a drag at this travel; under it, it is a click.
export const CLAIM_PX = 8
// How far off straight-down a titlebar drag may lean and still be read
// as a pour rather than a move: |dx| <= dy * this, a +-26 deg cone.
export const POUR_CONE = 0.5
// Minimum graspable remainder left inside the desk edges and clear of dock.
export const KEEP = 44
export const MIN_END_SLOPE = 3
