// Studio room — what a /gpu finish reflects around the canvas's own lights.
//
// The law: the room is the one three.js bakes, so its shapes and radiance are
// those of packages/react/src/primitives/surface/studioRoom.ts, and a shader
// works them out for each pixel instead of reading a map. Each panel is the
// share of a round lobe that falls on it, as reflectedPanelAuthor.ts works out
// the canvas's own panel. A smoothstep in its place was too bright by up to 1.05
// at roughness 0.5, where the walls are 0.22, and Frosted glass drew 6.7 levels
// away from three.js (M5, 2026-12-27).
//
// Ownership: this module owns the room's light. finishAuthor.ts decides how much
// of it a surface reflects.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import { litShare } from './reflectedPanelAuthor'

// How the room's panels blur with roughness, fitted to sampled lobes: on a smooth
// coat as the canvas's own panel does (LOBE_SPREAD in reflectedPanelAuthor.ts),
// and less on a rough body, whose light also blends toward the room's average.
const ROOM_LOBE_SPREAD = d.f32(2.0)
const ROOM_SPREAD_FALLOFF = d.f32(2.25)
const ROOM_AVERAGE_POWER = d.f32(2.25)

/**
 * The light the studio's room gives a matte face toward `n`: its radiance
 * averaged with cosine weights, which three.js bakes. It is a fit to the room
 * in packages/react/src/primitives/surface/studioRoom.ts, over all directions
 * within 0.007 of the exact value, and within 0.015 where `isGrad` is 1.
 * `fillPanel` is what the panel behind the viewer adds. It fades out over the
 * faces that see only part of the panel, and leans up where the panel is
 * brighter toward its top.
 */
export const studioRoomIrradiance = tgpu.fn([d.vec3f, d.f32, d.f32], d.f32)((n, isGrad, ownPanel) => {
  'use gpu'
  const towardFill = n.z + 0.14 * isGrad * n.y
  const fillPanel = std.mix(d.f32(0.036), d.f32(0.107), isGrad) * (towardFill + std.sqrt(towardFill * towardFill + 0.037))
  return 0.304 + n.y * (0.232 + 0.15 * n.y) + std.select(fillPanel, d.f32(0.0), ownPanel > 0.5)
})

/**
 * What a reflection toward `dir` blends into as its surface gets rougher. It is
 * fitted to the blend in `studioEnvSample`, so at roughness 1 it is off by
 * 0.012 to 0.015 rms. The matte light in its place is closer there, and up to
 * 0.006 further away between roughness 0.5 and 0.9 (sampled lobes, 2026-12-28).
 */
const roughReflectionTarget = tgpu.fn([d.vec3f, d.f32, d.f32], d.f32)((dir, isGrad, ownPanel) => {
  'use gpu'
  const fillPanel = std.select(std.mix(d.f32(0.059), d.f32(0.216), isGrad), d.f32(0.0), ownPanel > 0.5)
  return 0.319 + dir.y * (0.246 + 0.139 * dir.y) + std.max(dir.z, d.f32(0.0)) * fillPanel
})

/**
 * How much of a lobe `spread` wide lies past four hard edges, each `x` away, from -1 for none to 1 for all: twice
 * `litShare` without a fade, less 1, which takes one square root an edge in place of two.
 */
const pastEdges = tgpu.fn([d.vec4f, d.vec4f], d.vec4f)((x, spread) => {
  'use gpu'
  return x.mul(std.inverseSqrt(x.mul(x).add(spread.mul(spread))))
})

/** `pastEdges` for the left, right, bottom and top edges of a panel `halfSize` around 0, seen from `p` on its plane. */
const pastPanelEdges = tgpu.fn([d.vec2f, d.vec2f, d.vec2f], d.vec4f)((p, halfSize, spread) => {
  'use gpu'
  const edges = d.vec4f(p.x + halfSize.x, p.x - halfSize.x, p.y + halfSize.y, p.y - halfSize.y)
  return pastEdges(edges, d.vec4f(spread.x, spread.x, spread.y, spread.y))
})

/**
 * The studio's room as a surface this rough reflects it along `dir`: three.js
 * bakes the same room (packages/react/src/primitives/surface/studioRoom.ts).
 * The ceiling panel is 10 by 10 at a height of 5.9, and the fill panel behind
 * the viewer 10 by 4 at a distance of 7, brighter toward its top where `isGrad`
 * is 1. Each is the share of a round lobe that falls on it. Toward roughness 1
 * the lobe blends into `roughReflectionTarget`. Against sampled lobes it is off by at
 * most 0.035 rms at any roughness, where the walls are 0.22 (2026-12-27).
 * `ownPanel` is 1 where the canvas has a panel of its own, and the room then
 * leaves out its fill panel.
 */
export const studioEnvSample = tgpu.fn([d.vec3f, d.f32, d.f32, d.f32], d.f32)((dir, roughness, isGrad, ownPanel) => {
  'use gpu'
  const r2 = roughness * roughness
  const lobe = (ROOM_LOBE_SPREAD * r2) / (r2 * ROOM_SPREAD_FALLOFF + 1.0)
  const above = d.vec2f(dir.x, dir.z).div(std.max(dir.y, d.f32(1e-3)))
  const aboveSpread = above.mul(above).add(1.0).mul(lobe)
  const pastCeiling = pastPanelEdges(above, d.vec2f(5.0 / 5.9), aboveSpread)
  const ceiling = (pastCeiling.x - pastCeiling.y) * (pastCeiling.z - pastCeiling.w) * 0.25
  let env = std.mix(d.f32(0.22), d.f32(1.2), ceiling * std.saturate(dir.y * 10.0))
  if (ownPanel < 0.5) {
    const behind = d.vec2f(dir.x, dir.y).div(std.max(dir.z, d.f32(1e-3)))
    const behindSpread = behind.mul(behind).add(1.0).mul(lobe)
    const pastFill = pastPanelEdges(behind, d.vec2f(5.0 / 7.0, 2.0 / 7.0), behindSpread)
    const pastTop = pastFill.w * 0.5 + 0.5
    const rows = (pastFill.z - pastFill.w) * 0.5
    const brightRows = litShare(behind.y, d.f32(1.2 / 7.0), behindSpread.y) - pastTop
    const fill = std.mix(rows * (0.6 - 0.22), rows * (0.12 - 0.22) + brightRows * (2.6 - 0.12), isGrad)
    env += fill * (pastFill.x - pastFill.y) * 0.5 * std.saturate(dir.z * 10.0)
  }
  return std.mix(env, roughReflectionTarget(dir, isGrad, ownPanel), std.pow(roughness, ROOM_AVERAGE_POWER))
})
