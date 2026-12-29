// Light law — where a point light above the page puts the shadow of
// type standing off it.
//
// The law: a light at height H over the page and a fragment p on the page
// see the occluder plane at height h where the ray from light to p crosses
// it: q = light + (p - light) · (1 - h / H). Ink at q shades p. That
// point sits on the light's side of p, so every shadow falls away from the
// light.
//
// Ownership: this module owns the default light height and the glyph standoff.
// lightShadowMaterial.ts owns the node graph that applies them per fragment. LightLamp.tsx
// owns where the light is.

export interface Point {
  readonly x: number
  readonly y: number
}

/** Default height in CSS px; the control spans 220–600. Decision #50. */
export const LIGHT_HEIGHT = 260
/** At the largest headline size, CSS px; scales with the type. Decision #50. */
export const GLYPH_STANDOFF = 64
/** Selected line boxes the shadow shader can raise, one uniform slot each. */
export const SELECTION_SLOTS = 8
