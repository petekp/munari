// Reflected panel, authored — `lighting.panel` as a /gpu finish reflects it.
//
// The law: the same formula and constants as
// packages/react/src/primitives/surface/finishPanel.ts, which says where the
// numbers come from, so equal options draw equal panels on both renderers. The
// roughness passed in has the floor from finishReliefAuthor.ts.
//
// The panel's code costs the GPU about 5 % of a finish's frame time even where
// a uniform skips it (M2, 2026-12-26). So `finishHasPanel` is a WGSL override:
// finishLookup.ts sets it to false on a canvas without a panel, and the
// compiler drops the code. Left at its default, the uniform alone decides.
//
// Ownership: this module owns the panel's shape under a roughness. The frame's
// `panel` (author.ts) carries the values, and finishAuthor.ts adds the result
// to the light the body and the coat reflect.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'

/** The panel finishes reflect (`lighting.panel`), its axes in world space. */
export const SurfacePanelUniforms = d.struct({
  /** xyz: along the panel's width. w: the tangent of half of it. */
  right: d.vec4f,
  /** xyz: along the panel's height. w: the tangent of half of it. */
  up: d.vec4f,
  /** xyz: toward the panel. w: 1 while the canvas has a panel. */
  toward: d.vec4f,
  /** xyz: linear radiance. w: how far the edge fades to each side, as a tangent. */
  light: d.vec4f,
})

const finishHasPanelOverride = tgpu['~unstable'].declare('override finishHasPanel: bool = true;')
const finishHasPanel = tgpu['~unstable'].rawCodeSnippet('finishHasPanel', d.bool, 'constant', false)

/** 1 where the canvas has a panel of its own, else 0. */
export const ownPanelShare = tgpu.fn([SurfacePanelUniforms], d.f32)((panel) => {
  'use gpu'
  // TypeGPU writes a declaration into the shader where a function names it.
  // eslint-disable-next-line no-unused-expressions
  finishHasPanelOverride.$
  return std.select(d.f32(0.0), panel.toward.w, finishHasPanel.$)
})

const LOBE_SPREAD = d.f32(2)
const FADE_HIDDEN = d.f32(4)

/** The lobe's share on the lit side of an edge `x` away that fades over `fade` to each side. */
export const litShare = tgpu.fn([d.f32, d.f32, d.f32], d.f32)((x, fade, spread) => {
  'use gpu'
  const near = x + fade
  const far = x - fade
  const spread2 = spread * spread
  const share = x / (std.sqrt(near * near + spread2) + std.sqrt(far * far + spread2)) + 0.5
  return std.mix(share, std.smoothstep(d.f32(0.0), d.f32(1.0), share), fade / (fade + spread * FADE_HIDDEN))
})

const within = tgpu.fn([d.f32, d.f32, d.f32, d.f32], d.f32)((x, halfSize, fade, spread) => {
  'use gpu'
  return litShare(x + halfSize, fade, spread) - litShare(x - halfSize, fade, spread)
})

/** The panel along `ray` for a surface this rough, linear light. It takes derivatives, so call it where every fragment does. */
export const reflectedPanel = tgpu.fn([SurfacePanelUniforms, d.vec3f, d.f32], d.vec3f)((panel, ray, roughness) => {
  'use gpu'
  const ahead = std.dot(ray, panel.toward.xyz)
  const onPanel = d.vec2f(std.dot(ray, panel.right.xyz), std.dot(ray, panel.up.xyz)).div(std.max(ahead, d.f32(1e-3)))
  const lobe = (LOBE_SPREAD * roughness * roughness) / (roughness * roughness + 1.0)
  const spread = onPanel.mul(onPanel).add(1.0).mul(lobe).add(std.fwidth(onPanel).mul(0.5))
  const share = within(onPanel.x, panel.right.w, panel.light.w, spread.x) * within(onPanel.y, panel.up.w, panel.light.w, spread.y)
  return panel.light.xyz.mul(share * std.saturate(ahead * 10.0))
})
