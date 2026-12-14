// SDF glass tuning — the parameters a glass panel takes, the capacity of each
// satellite array, the lab's tuned defaults, and the ripple's retirement window.
//
// The law: GlassParams is the whole of a panel's look, and every array the
// shader reads has a fixed capacity (MAX_*), because uniform arrays are
// finite. The values and their reasons are on each field below.
//
// Ownership: glassSdf.tsx re-exports all of it; its compositor uploads these
// values each frame.

export interface GlassParams {
  /** Corner radius, world units. The shape's only geometric input. */
  radius: number
  /** Width of the lensing rim. Everything inside this is flat glass. */
  bezel: number
  /** How far the rim bulges — the "how thick does it look" knob. */
  thickness: number
  /** How far a refracted ray travels before we re-project it: bend strength. */
  spread: number
  ior: number
  chroma: number
  roughness: number
  tint: string
  tintAmount: number
  /** Gain on the light piped out at the rim — a multiplier, not an addition. */
  edgeLight: number
  /**
   * How much environment the grazing bezel mirrors, at full Fresnel. This is
   * what keeps the edge the colour of the room rather than the colour of a
   * constant: raise it and the outline picks up more of whatever the panel is
   * standing in front of.
   */
  edgeReflect: number
  /**
   * Peak displacement of the living boundary, world units. Keep it small — a
   * distance field with an angle-varying term added no longer has a unit
   * gradient, and a large warp makes the bezel width drift around the outline.
   * 0 restores a perfectly still edge (and the cheap analytic gradient).
   */
  edgeWarp: number
  /** How fast the boundary breathes. */
  edgeWarpSpeed: number
  specular: number
  inkOpacity: number
  /** Smooth-min blend radius for coplanar satellites, world units. */
  smooth: number
  /** Peak wave HEIGHT a unit impulse adds, world units. 0 disables ripples. */
  rippleAmp: number
  /** Capillary phase constant K = 4/(27 sigma/rho): sets the wave scale. */
  rippleK: number
  /** Viscosity — how fast the short leading waves are eaten. */
  rippleNu: number
  /** Source radius: a contact is not a delta impulse. World units. */
  rippleSource: number
  /** Bulk loss, seconds. */
  rippleDecay: number
  /**
   * Seconds before a ripple is retired from the array. A slot budget, not a
   * physical constant — `rippleRetirement` fades the ripple out over the last
   * stretch of it so the eviction is never visible.
   */
  rippleLife: number
  /**
   * Reference wave speed, world units per second — the c in v/c. Only ripples
   * carrying a velocity use it. LOWER makes a moving source lean its wake
   * harder, because the same speed is a larger fraction of the wave's.
   */
  rippleWaveSpeed: number
  /** How far the ripple drags the DOM's UV with it. 0 keeps text crisp. */
  rippleInk: number
  /** Peak brightness a unit strike adds. 0 disables glows entirely. */
  glowAmp: number
  /** The colour the bloom fades out through; its heart is always white. */
  glowColor: string
  /** How far the bloom opens over its life, world units. */
  glowReach: number
  /** Seconds from strike to dark — also when the emitter retires it. */
  glowLife: number
}

/**
 * A circle sharing the panel's plane, unioned into its field.
 *
 * Deliberately a plain mutable object, not React state: the scene animates
 * these every frame and the compositor reads them every frame, so the array
 * identity is the contract and nothing in between needs to re-render.
 */
export interface GlassBlob {
  /** Centre in panel-local world units — (0,0) is the panel's centre. */
  x: number
  y: number
  r: number
}

/**
 * A rounded rect sharing the panel's plane, unioned into its field.
 *
 * This is what makes a panel a LAYOUT rather than a card: two of these that
 * start coincident and then move apart *melt* into two panes, because the
 * union of two distances necks and snaps where the union of two meshes would
 * only have stopped overlapping. Same mutable-in-place contract as GlassBlob.
 */
export interface GlassRect {
  /** Centre in panel-local world units — (0,0) is the panel's centre. */
  x: number
  y: number
  /** Half extents. */
  hw: number
  hh: number
  /** Corner radius. */
  r: number
}

/**
 * A wave packet expanding across the panel's surface from where a satellite
 * made or broke contact. `t0` is a clock timestamp; the compositor turns it
 * into an age, so the wave loop reads no clock.
 */
export interface GlassRipple {
  x: number
  y: number
  t0: number
  /** Signed: negative recoils the surface, which is what a release does. */
  amp: number
  /**
   * Velocity of whatever made the ripple, panel-local world units per second.
   * Optional, and omitting it is not a degraded path: a ripple with no
   * velocity gets the stationary circular law exactly. Supplying it makes the
   * wave lean the way its source was going — see the Doppler note in the
   * shader's wave loop, and `rippleWaveSpeed` below for the reference c.
   */
  vx?: number
  vy?: number
  /**
   * Radius of the thing that MADE this ripple, world units. Defaults to the
   * panel's `rippleSource`.
   *
   * It is the spectrum knob, not a size knob: a source cannot radiate
   * wavelengths shorter than itself, so a broad source gives a low-frequency
   * ring and a small one gives a fine, tight, fast-fading disturbance. That
   * is the whole difference between a body striking the sheet (source = the
   * contact patch) and a body leaving it (source = the neck of the liquid
   * bridge at pinch-off, much smaller than the body).
   */
  src?: number
}

/**
 * Light struck into the panel where a pointer landed. Same mutable-array
 * contract as GlassRipple, and the same `t0 < 0 means stamp me` convention:
 * the array's owner knows the clock, a click handler should not have to.
 *
 * A ripple and a glow are deliberately separate primitives even though a real
 * tap would make both. A ripple is geometry — it tilts the surface and every
 * refracted ray moves with it. A glow is radiometry — the surface is
 * untouched and only the light changes. Fusing them would mean a scene could
 * never have one without the other.
 */
export interface GlassGlow {
  /** Centre in panel-local world units — (0,0) is the panel's centre. */
  x: number
  y: number
  t0: number
  amp: number
}

/** How many circular satellites one panel may carry. */
export const MAX_BLOBS = 6
/** How many rounded-rect satellites. */
export const MAX_RECTS = 12
/**
 * Concurrent ripples per panel. Ten, because a
 * satellite crossing the panel emits a TRAIN as it goes rather than one ping
 * on arrival, and a single crossing therefore has four or five fronts alive
 * at once. Six was sized for a staggered emergence where each source fired
 * once; at that budget a second satellite entering would evict the first
 * one's wake out from under it mid-flight.
 */
export const MAX_RIPPLES = 10

/**
 * Fraction of a ripple's budgeted life spent easing out. The window is
 * inert before this, so the wave's own physics owns the early life.
 */
const RETIRE_FRACTION = 0.45

/**
 * The retirement window. This is NOT part of the wave law and is applied
 * here, per ripple per frame, rather than in the shader per pixel.
 *
 * `rippleLife` is not a property of water: it exists because the uniform
 * array is finite and something must eventually be evicted. That makes the
 * horizon a budget, and a budget that shows is a bug — with life 1.8s against
 * decay 1.2s a ripple still carried about a fifth of its envelope at the
 * moment it was dropped, so it vanished between two frames instead of
 * dissipating. Bending `rippleDecay` down until the tail happened to be
 * invisible by the horizon would have made every ripple die faster to fix a
 * problem about arrays; instead the law keeps its own decay and this window
 * closes the ripple out over the last stretch, reaching exactly zero AT the
 * horizon for any pairing of the two.
 */
export function rippleRetirement(age: number, life: number): number {
  if (!(life > 0) || age >= life) return 0
  if (age <= 0) return 1
  const k = Math.min(1, (1 - age / life) / RETIRE_FRACTION)
  return k * k * (3 - 2 * k)
}
/**
 * Concurrent strikes per panel. Four, because
 * a person mashing a button is a real input and the fourth press must not
 * silently delete the first one's light while it is still bright.
 */
export const MAX_GLOWS = 4


// Tuned in the browser against the lab's own wall (loud, high-frequency,
// live DOM). The two that matter most: `roughness` above ~0.15 stops being
// frost and starts being fog, because the frost is a blur of the
// ALREADY-COMPOSITED image rather than a rough-surface BSDF; and `bezel` is
// the whole look — it is how much of the panel is lens.
export const GLASS_DEFAULTS: GlassParams = {
  radius: 0.16,
  // A thin rim over a long throw. Almost all of the panel is flat middle, so
  // the ink stays legible, and what bending there is happens in a narrow band
  // at the edge — which is where the eye looks for the evidence anyway.
  bezel: 0.03,
  thickness: 0.16,
  spread: 1.09,
  ior: 2.2,
  chroma: 0.05,
  roughness: 0.13,
  tint: '#dfe8ff',
  // Off on the card. The colour stays because the CTA still uses it; a sheet
  // this large tinted at all reads as a coloured filter laid over the wall
  // rather than as glass in front of it.
  tintAmount: 0,
  // Piped light, full reflectivity and hot speculars, against a dead-flat
  // outline: the edge does all the work of saying "solid object", and none of
  // it comes from movement.
  edgeLight: 1.52,
  edgeReflect: 1,
  edgeWarp: 0,
  edgeWarpSpeed: 0,
  specular: 2,
  inkOpacity: 1,
  // The card's merge radius, and wider than a satellite (r ≈ 0.09–0.18): a
  // blob starts necking into the sheet well before it touches, so arrivals
  // read as surface tension taking hold rather than as contact. RIPPLE_BAND
  // in Glass.tsx is derived from this — half of it — so widening the merge
  // also widens the hysteresis that stops a grazing bead from firing a ripple
  // every frame. The CTA keeps the old 0.14, because the only thing merging
  // into a button is the press bulge and that wants a tighter neck.
  smooth: 0.245,
  // Ripples. `rippleK` is the only scale knob: the train is self-similar
  // along r ~ t^(2/3), so raising K makes the whole pattern finer AND slower
  // together, the way a real change in surface tension would. `rippleNu`
  // decides how far the fine leading waves get before viscosity eats them —
  // it is the difference between water and syrup.
  rippleAmp: 0.5,
  rippleK: 3.0,
  rippleNu: 0.0018,
  rippleSource: 0.04,
  // A long time constant against a short window. The sheet loses its motion
  // slowly — exp(-t/3.4) is still at 66% when the 1.4s budget runs out — so
  // almost the whole fade is the retire taper in `rippleRetirement` rather
  // than the bulk loss. That is the taper working as designed (it reaches
  // exactly zero at the horizon for ANY pairing), and it is what buys a calm
  // sheet that keeps moving instead of a lively one that stops.
  rippleDecay: 3.4,
  rippleLife: 1.4,
  // Measured against the train it has to be commensurate with, not guessed:
  // at K = 3 the crest holding phase 2π sits at r = (2π t²/K)^(1/3), so its
  // speed dr/dt = (2/3)(r/t) is about 1.3 units/s through the middle of a
  // ripple's life.
  //
  // c sits well ABOVE that now. The lab's satellites cross at 0.95–1.75
  // units/s (orbSpan 6.2, orbCycle 13, six lanes), which at c = 2.9 is a Mach
  // number of 0.33–0.60 — subsonic all the way across, where an earlier
  // c = 1.55 put the fastest lanes over 1.0 and the wake became a shock. The
  // wake is meant to be evidence that something passed, not the loudest event
  // on the sheet, so nothing here is allowed to go supersonic.
  rippleWaveSpeed: 2.9,
  // Just enough that the ink shifts with the surface it is printed on. Past
  // a few hundredths the type starts swimming and the panel stops reading as
  // a page behind glass.
  rippleInk: 0.02,
  // The strike. `glowReach` was measured down from 0.5 in the browser: at
  // half a world unit the front had crossed the CTA's whole half-width inside
  // the first frames, so the panel came up uniformly lit and the one thing
  // the interaction is FOR — showing where the finger landed — was the first
  // thing lost. Under a third of a unit the bloom stays a place on the button
  // instead of a state of it. `glowLife` is short for the neighbouring
  // reason: long enough to watch the front open, short enough that a second
  // press reads as answered rather than queued.
  glowAmp: 1.9,
  glowColor: '#ffb38a',
  glowReach: 0.32,
  glowLife: 0.8,
}
