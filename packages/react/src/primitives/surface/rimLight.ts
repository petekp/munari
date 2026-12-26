// Rim light — the studio's second light, which grazes a card from one side.
//
// The law: `direction` says where the light comes from, clockwise from the
// top of the page as a CSS gradient's angle runs, and `elevation` how high
// above the page it stands. Both renderers resolve the rim here, so equal
// options light a card equally.
//
// The default direction is the upper left, so a beveled card is brightest at
// its upper left corner. That is the intended look, and
// `lighting.rim.direction` moves it (docs/decisions/renderer.md #79).
//
// Ownership: this module owns the rim's defaults and its direction. finishRig.tsx
// turns them into a three light, and gpuGeometry.ts into frame uniforms.

import type { SurfaceLighting } from './surfaceLight'

const RIM_DIRECTION = 315
// Charlie sheen peaks where the half vector leans far from the normal, which
// an overhead key seen from the front gives only at the rounded edges, so the
// rim stands this low. By eye, unmeasured.
const RIM_ELEVATION = 15
/** The rim's own color, sRGB: a warm white. */
const RIM_COLOR = '#fff4e6'

export interface ResolvedRim {
  /** Relative to the studio rim, which is 1; 0 when the rim is off. */
  readonly brightness: number
  /** sRGB hex. */
  readonly color: string
  /** The unit vector toward the light, along the page's right, its up, and out of it toward the viewer. */
  readonly toward: readonly [right: number, up: number, out: number]
}

export function resolveRim(lighting: SurfaceLighting): ResolvedRim {
  const given = lighting === 'none' || lighting === 'studio' ? undefined : lighting.rim
  const { brightness = 1, elevation = RIM_ELEVATION, direction = RIM_DIRECTION, color = RIM_COLOR } = given || {}
  const above = (elevation * Math.PI) / 180
  const clockwise = (direction * Math.PI) / 180
  const across = Math.cos(above)
  return {
    brightness: lighting === 'none' || given === false ? 0 : brightness,
    color,
    toward: [Math.sin(clockwise) * across, Math.cos(clockwise) * across, Math.sin(above)],
  }
}
