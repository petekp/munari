// Edge light author — what the two /gpu edge light shaders share: their
// uniforms and how a point on or around a card is lit.
//
// The law: these are the compiled twins of the nodes in
// packages/react/src/primitives/surface/SurfaceEdgeLightMeshes.tsx, whose
// preamble says why the light is shaped so. Both read their numbers from
// `EDGE_LOOK` in @munari/core, and the outline is the one the finishes shade
// their edge from.
//
// Ownership: edgeLightFace.material.ts and edgeLightGlow.material.ts are the
// two fragments. `munari compile` writes a manifest beside each, and
// packages/react/src/gpu/edgeLight/ holds the welded copy the runtime loads
// (tests/registry/finishManifestsWeld.test.ts).

import { EDGE_LOOK } from '@munari/core'
import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'

import { surfaceCardOutline } from '../finishReliefAuthor'

export const EdgeLightUniforms = d.struct({
  /** The point under the key on the card, CSS px from the card's center, y down. */
  light: d.vec2f,
  /** The key's brightness. */
  power: d.f32,
  highlightLength: d.f32,
  /** Linear light. */
  color: d.vec3f,
  line: d.f32,
  /** The color the card's material draws where the capture is clear, linear light. */
  body: d.vec3f,
  innerGlow: d.f32,
  outerGlow: d.f32,
})

export const EDGE_LIGHT_UNIFORMS_DEFAULT = {
  light: [0, 0],
  power: 1,
  highlightLength: 128,
  color: [1, 1, 1],
  line: 1,
  body: [0, 0, 0],
  innerGlow: 1,
  outerGlow: 1,
} as const

/** Group 3: the face draw runs under its card's vertex stage, whose layout holds groups 0 to 2. */
export const edgeLightLayout = tgpu.bindGroupLayout({ u: { uniform: EdgeLightUniforms } }).$idx(3)

const EdgeShine = d.struct({
  /** From the drawn outline, CSS px, negative inside. */
  distance: d.f32,
  /** From the outline with no corner sharper than the mix's. */
  softDistance: d.f32,
  /** The key's own image in the edge. */
  highlight: d.f32,
  /** The key's soft fall over the whole edge. */
  wash: d.f32,
})

/** The key's image in one straight side: `along` and `across` are CSS px to the key, `facing` how far the side leans to it. */
const sideImage = tgpu.fn([d.f32, d.f32, d.f32, d.f32], d.f32)((along, across, facing, highlightLength) => {
  'use gpu'
  const a = along / std.max(highlightLength * 0.5, d.f32(1.0))
  const b = across / d.f32(EDGE_LOOK.highlightReach)
  return (std.exp(-(a * a)) / (b * b + 1.0)) * (facing * 0.3 + 0.7)
})

/** How `at`, CSS px from the card's center with y down, is lit given its precomputed `drawn` outline. */
export const edgeShineFromOutline = tgpu.fn([d.vec2f, d.vec2f, d.vec4f, d.vec3f], EdgeShine)((at, half, radii, drawn) => {
  'use gpu'
  const key = edgeLightLayout.$.u
  const soft = surfaceCardOutline(at, half, radii, std.min(d.f32(EDGE_LOOK.leastMixRadius), std.min(half.x, half.y)))
  const toOutline = std.select(drawn.yz.mul(drawn.x), soft.yz.mul(soft.x), drawn.x < 0.0)
  const toward = key.light.sub(at.sub(toOutline))
  const upright = sideImage(toward.y, toward.x, std.sign(soft.y) * d.f32(EDGE_LOOK.leanX), key.highlightLength) * soft.y * soft.y
  const level = sideImage(toward.x, toward.y, std.sign(soft.z) * d.f32(EDGE_LOOK.leanY), key.highlightLength) * soft.z * soft.z
  const direct = key.light.sub(at)
  const washReach = d.f32(EDGE_LOOK.washReach)
  const wash = 1.0 / (std.dot(direct, direct) / (washReach * washReach) + 1.0)
  return EdgeShine({
    distance: drawn.x,
    softDistance: soft.x,
    highlight: (upright + level) * key.power,
    wash: wash * key.power,
  })
})

/** How `at`, CSS px from the card's center with y down, is lit. */
export const edgeShine = tgpu.fn([d.vec2f, d.vec2f, d.vec4f], EdgeShine)((at, half, radii) => {
  'use gpu'
  const drawn = surfaceCardOutline(at, half, radii, 0.0)
  return edgeShineFromOutline(at, half, radii, drawn)
})

/** One 8-bit level. */
export const LEVEL: number = 1 / 255

/** The brightest channel. */
export const brightestOf = tgpu.fn([d.vec3f], d.f32)((color) => {
  'use gpu'
  return std.max(color.x, std.max(color.y, color.z))
})
