// Surface finish — the physical look a Surface's mesh wears, as plain data.
//
// The law: a finish is a value, never a renderer object, so page code builds
// one on the server and before any canvas mounts, and the page bundle stays
// free of three (surfaceSceneLookup.tsx). A field a finish leaves out takes
// its neutral default, which is a plain dielectric with no layers; a layer is
// present when its object is present, and its amount is then a uniform. So
// an amount that crosses zero rebuilds nothing, and a layer added or removed
// rebuilds that one Surface's material (decisions.md #79).
// A glass finish (`transmission`) is tinted by `color`, because glass's color
// is the light its body absorbs: one field, read the same way on the page and
// in the scene (decisions.md #80).
//
// `color` decides who paints the body. A color is painted by the material,
// and Munari writes it as `--munari-body` on the page copy and
// `transparent` into the capture (surfaceBodyColor.ts). Null leaves the body to
// the HTML in both places, and the whole capture is lit.
//
// Ownership: this module owns the finish's shape, its defaults and the
// context a Root hands its mesh. SurfaceFinishMaterial builds the material.

import { createContext, useState } from 'react'

/**
 * The relief a finish carries. A change of kind builds a new material.
 * - `orange-peel`: the ripples of a sprayed lacquer. Needs `coat`.
 * - `brushed`: grooves along x, as on brushed metal.
 * - `pile`: velvet pile in patches.
 * - `glaze`: the slow waviness of a fired glaze. Needs `coat`.
 * - `crumple`: the flat facets of crumpled foil.
 * - `fiber`: paper fibers and tooth. The fibers also tint the body.
 * - `dots`: raised dots, as on a rubber grip.
 * - `honeycomb`: hexagonal cells pressed into the sheet.
 */
export type SurfaceDetailKind = 'orange-peel' | 'brushed' | 'pile' | 'glaze' | 'crumple' | 'fiber' | 'dots' | 'honeycomb'

/** Light along a Surface's rounded outline, from the canvas's key light. Each strength is 0 for none and 1 for the default. */
export interface SurfaceEdgeLight {
  /** Strength of the thin bright line on the outline. */
  readonly line?: number
  /** Strength of the light that falls outside the outline, onto what is behind the Surface. */
  readonly outerGlow?: number
  /** Strength of the light just inside the outline. */
  readonly innerGlow?: number
  /** How long the bright part of the line is on a straight edge, in CSS px. Default 128. */
  readonly highlightLength?: number
  /** sRGB hex. Default: the key light's own color. */
  readonly color?: string
}

export interface FinishValues {
  /** Body color, sRGB hex. Null: the HTML paints the body and the whole capture is lit. */
  color: string | null
  /** Read only when `color` is set: `lit` prints the capture on the body as albedo; `unlit` lays it over the lit body. */
  text: 'unlit' | 'lit'
  roughness: number
  metalness: number
  ior: number
  /** Weight of the base layer's dielectric reflection (three's `specularIntensity`). */
  specularIntensity: number
  /** A clear coat over the base. */
  coat: { amount: number; roughness: number } | null
  /** Fabric sheen; `color` is sRGB hex. */
  sheen: { amount: number; color: string; roughness: number } | null
  /** A stretched highlight; `rotation` is radians in the Surface's UV frame. */
  anisotropy: { amount: number; rotation: number } | null
  /** A thin film over the base: `thickness` is the thickest film in nm, `variation` how far it thins as a fraction of that, `scale` its pattern's feature size in CSS px. */
  film: { amount: number; ior: number; thickness: number; variation: number; scale: number } | null
  /**
   * How much of the studio key's light scatters under the surface, 0 to 1.
   * Draws nothing under `lighting="none"` or an orthographic camera.
   */
  scatter: { amount: number } | null
  /**
   * Glass. `amount`, 0 to 1, is how much of the light passes through, showing
   * what the canvas drew behind the Surface. `roughness` blurs it. `color`
   * tints light that passes straight through, and tints a slanted path more, as
   * at a rounded edge. `thickness`, in CSS px, sets how far the glass bends
   * what is behind it. `dispersion` is 20 / Abbe number, 0 for none. Draw glass
   * after what it covers: give its mesh a higher `renderOrder`, or put it
   * nearer the camera. Give it a `color` in the finish too, or reflections show
   * only where the content paints.
   */
  transmission: { amount: number; thickness: number; dispersion: number } | null
  /**
   * Light along the outline, nearest the canvas's key light, that follows the
   * element's own `border-radius`. `{}` is the default look. The key's
   * `brightness` scales it and `lightGain` does not. Draws nothing under
   * `lighting="none"` or an orthographic camera.
   */
  edgeLight: SurfaceEdgeLight | null
  /** A rounded edge `width` CSS px wide; `rimColor` (sRGB hex) is the body at the rim, null keeps `color`. */
  edge: { width: number; rimColor: string | null }
  /**
   * Surface relief: `scale` is the size of its features in CSS px, and `depth`
   * scales how steep they are.
   */
  detail: { kind: SurfaceDetailKind; scale: number; depth: number } | null
  /** A crackle network darkening the body by `amount`, cells `scale` CSS px across. */
  crackle: { amount: number; scale: number } | null
  /** Adds the body color, times this, as light of its own on top of the lighting. */
  emissiveIntensity: number
  /** What the finish reflects besides the lights: one even tone, or a fill that brightens toward the top. */
  environment: 'even' | 'gradient'
  /** Scales the direct lights on this finish, 0 or more; the environment and emission do not scale. */
  lightGain: number
  side: 'front' | 'double'
  /**
   * What the page copy paints to resemble the lit body: `image` is CSS
   * background-image layers over the body color, and `shadow` a box-shadow.
   * Your CSS reads them as `--munari-body-image` and `--munari-body-shadow`. In
   * the capture both are `none`. Read only when `color` is set.
   */
  pageLook: { image: string; shadow: string } | null
}

/** A finish: any of FinishValues, each missing field at its neutral default. */
export type SurfaceFinish = { readonly [K in keyof FinishValues]?: FinishValues[K] }

// The neutral finish is the lit slab Surface.LitMaterial drew: roughness
// 0.55 and a dielectric at three's defaults (IOR 1.5, full specular).
export const NEUTRAL_FINISH: Readonly<FinishValues> = Object.freeze({
  color: null,
  text: 'unlit',
  roughness: 0.55,
  metalness: 0,
  ior: 1.5,
  specularIntensity: 1,
  coat: null,
  sheen: null,
  anisotropy: null,
  film: null,
  scatter: null,
  transmission: null,
  edgeLight: null,
  edge: Object.freeze({ width: 0, rimColor: null }),
  detail: null,
  crackle: null,
  emissiveIntensity: 0,
  environment: 'even',
  lightGain: 1,
  side: 'front',
  pageLook: null,
})

/** Every field of a finish, the missing ones at their neutral defaults. */
export function resolveFinish(finish: SurfaceFinish): FinishValues {
  return { ...NEUTRAL_FINISH, ...withoutUndefined(finish) }
}

/**
 * Whether a finish draws blended, writing no depth. An opaque mesh writes depth and
 * blends nothing, as its default material does. Glass blends on any mesh, because
 * where the canvas behind it is empty the page shows through it (decisions.md #80).
 */
export function finishBlends(finish: FinishValues, meshTransparent: boolean): boolean {
  return meshTransparent || finish.transmission !== null
}

function withoutUndefined(finish: SurfaceFinish): SurfaceFinish {
  const defined: { -readonly [K in keyof FinishValues]?: FinishValues[K] } = {}
  // SAFETY: SurfaceFinish's keys are FinishValues' keys, and a caller's
  // object with extra keys only copies values no reader asks for.
  for (const key of Object.keys(finish) as (keyof FinishValues)[]) {
    if (finish[key] !== undefined) Object.assign(defined, { [key]: finish[key] })
  }
  return defined
}

/**
 * The finish a Root gives its HTML. The source host publishes it with the
 * part, so every mesh of the Surface wears it, including a mesh declared by
 * handle in another tree.
 */
export const SurfaceFinishContext = createContext<SurfaceFinish | null>(null)

/**
 * The previous finish while the next one holds the same values. An inline
 * `finish={{ … }}` is a new object each render; publishing each one would
 * notify every presenter of the Surface on every render.
 */
export function useHeldFinish(finish: SurfaceFinish | null): SurfaceFinish | null {
  const [held, setHeld] = useState(finish)
  const valuesChanged = held !== finish && JSON.stringify(held) !== JSON.stringify(finish)
  if (valuesChanged) setHeld(finish)
  return valuesChanged ? finish : held
}
