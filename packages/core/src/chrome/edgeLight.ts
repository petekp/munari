// Edge light look — the numbers that shape the light along a Surface's rounded
// outline: how far it reaches, how thin its line is and how strong each part.
//
// The law: three shader sources draw one light, so they read one table. The
// root entry's TSL nodes (SurfaceEdgeLightMeshes.tsx) read it as they build,
// and `munari compile` inlines it into the /gpu entry's WGSL from the author
// code (packages/cli/src/edgeLight/), so the two entries cannot drift apart
// by a constant.
//
// Ownership: core holds the values, because the binding and the compiler
// share no other module. The binding owns the fade and each Surface's own
// strengths (primitives/surface/edgeLightLaw.ts).

/**
 * The look approved by eye on 2026-12-25, on 420 × 236 px cards of #1b1b1d
 * over #0b0b0c. Lengths are CSS px, strengths are linear light.
 */
export const EDGE_LOOK = {
  /** How far across from the key an edge still catches half its image. */
  highlightReach: 200,
  /** The same for the key's soft fall over the whole outline. */
  washReach: 330,
  /**
   * A corner sharper than this mixes its two sides as if it were this round,
   * so the mix does not turn at a crease along the corner's diagonal.
   */
  leastMixRadius: 14,
  /** Which way the key leans: the left and top sides shine most. */
  leanX: -0.42,
  leanY: -0.9,
  /** The line's center inside the outline, and its solid and faded half widths. */
  lineInset: 0.8,
  lineSolid: 0.35,
  lineFaded: 1.35,
  lineWash: 0.065,
  lineHighlight: 0.95,
  lineFloor: 0.022,
  innerStrength: 0.075,
  innerFall: 5,
  outerNear: 0.2,
  outerNearFall: 5,
  outerFar: 0.035,
  outerFarFall: 20,
  /** Past this the outer glow is under one 8-bit level at default strength. */
  outerReach: 96,
  outerFadeFrom: 40,
} as const
