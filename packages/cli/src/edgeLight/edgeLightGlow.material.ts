// Edge light glow — the light a card's edge throws on what is behind it,
// drawn on a plane that reaches `EDGE_LOOK.outerReach` past the card's box.
// The runtime hands it the plane from -1 to 1, and the cards on the page that
// the glow stops at (packages/react/src/primitives/surface/pageCardCuts.ts).

import { EDGE_LOOK } from '@munari/core'
import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'

import { defineManifestMaterial, srgbOetf, surfaceLayout } from '../author'
import { screenNoise, surfaceCardOutline } from '../finishReliefAuthor'
import { brightestOf, EDGE_LIGHT_UNIFORMS_DEFAULT, edgeLightLayout, EdgeLightUniforms, edgeShineFromOutline, LEVEL } from './edgeLightAuthor'

/** One box a page card paints, in the target's pixels; y down. */
const PageCardCut = d.struct({
  /** Center, then half size. */
  box: d.vec4f,
  radii: d.vec4f,
  /** Left, top, right, bottom of what overflow leaves visible. */
  clip: d.vec4f,
  /** x only. */
  alpha: d.vec4f,
})

const glowLayout = tgpu
  .bindGroupLayout({ u: { uniform: EdgeLightUniforms }, cuts: { storage: (count: number) => d.arrayOf(PageCardCut, count) } })
  .$idx(3)

/** The share of the glow the page cards leave at `at`. A box edge lies between pixels, so half a pixel each way is its antialiasing. */
const leftByPageCards = tgpu.fn([d.vec2f], d.f32)((at) => {
  'use gpu'
  let left = d.f32(1.0)
  for (const cut of glowLayout.$.cuts) {
    const outline = surfaceCardOutline(at.sub(cut.box.xy), cut.box.zw, cut.radii, 0.0)
    const pastClip = std.max(std.max(cut.clip.x - at.x, at.x - cut.clip.z), std.max(cut.clip.y - at.y, at.y - cut.clip.w))
    const inBox = std.clamp(0.5 - outline.x, d.f32(0.0), d.f32(1.0))
    const inClip = std.clamp(0.5 - pastClip, d.f32(0.0), d.f32(1.0))
    left = left * (1.0 - inBox * inClip * cut.alpha.x)
  }
  return left
})

const vertex = tgpu.vertexFn({
  in: { position: d.location(0, d.vec3f), uv: d.location(1, d.vec2f) },
  out: { pos: d.builtin.position, at: d.vec2f },
})((input) => {
  'use gpu'
  const frame = surfaceLayout.$.frame
  const half = frame.size.mul(0.5)
  const radii = frame.radii
  const right = input.position.x > 0.0
  const top = input.position.y > 0.0
  const rTop = std.select(radii.x, radii.y, right)
  const rBot = std.select(radii.w, radii.z, right)
  const r = std.max(std.select(rBot, rTop, top), d.f32(0.0))
  const rClamped = std.min(r, std.min(half.x, half.y))
  const outerReach = d.f32(EDGE_LOOK.outerReach)
  // 0.58 < 2 - sqrt(2) (0.5858) leaves a small safety margin outside the expanded corner arc.
  const outerPull = (rClamped + outerReach) * 0.58
  const outerAt = half.add(outerReach).sub(input.uv.mul(outerPull))
  // Inner chamfer lies strictly inside drawn.x <= -2.0; collapses to (0, 0) for pills or tiny cards.
  const maxR = std.max(std.max(radii.x, radii.y), std.max(radii.z, radii.w))
  const canCut = half.x > maxR + 2.0 && half.y > maxR + 2.0
  const innerInset = d.vec2f(2.0).add(input.uv.mul(std.max(r - 2.0, d.f32(0.0))))
  const innerAt = std.select(d.vec2f(0.0), std.max(half.sub(innerInset), d.vec2f(0.0)), canCut)
  const place = input.position.xy.mul(std.select(outerAt, innerAt, input.position.z > 0.5))
  return { pos: frame.mvp.mul(d.vec4f(place, 0.0, 1.0)), at: d.vec2f(place.x, -place.y) }
})

const fragment = tgpu.fragmentFn({ in: { pos: d.builtin.position, at: d.vec2f }, out: d.vec4f })((input) => {
  'use gpu'
  const frame = surfaceLayout.$.frame
  const half = frame.size.mul(0.5)
  const drawn = surfaceCardOutline(input.at, half, frame.radii, 0.0)
  // Outside [-1.5, outerReach], smoothstep ends === 0 so no glow or page-cut test is needed.
  if (drawn.x < -1.5 || drawn.x > d.f32(EDGE_LOOK.outerReach)) return d.vec4f()
  const key = edgeLightLayout.$.u
  const shine = edgeShineFromOutline(input.at, half, frame.radii, drawn)
  const away = std.max(shine.distance, d.f32(0.0))
  const near = std.exp(-away / d.f32(EDGE_LOOK.outerNearFall)) * d.f32(EDGE_LOOK.outerNear)
  const far = std.exp(-away / d.f32(EDGE_LOOK.outerFarFall)) * d.f32(EDGE_LOOK.outerFar)
  const ends = (1.0 - std.smoothstep(d.f32(EDGE_LOOK.outerFadeFrom), d.f32(EDGE_LOOK.outerReach), away)) * std.smoothstep(-1.5, -0.5, shine.distance)
  const light = std.clamp(key.color.mul(shine.highlight * shine.highlight * (near + far) * ends * key.outerGlow), d.vec3f(0.0), d.vec3f(1.0))
  const encoded = srgbOetf(light)
  const brightest = brightestOf(encoded)
  // Clear color leaves what is under it as a discard would, and Safari draws the loop below faster without a discard (platform.md #66).
  if (brightest < LEVEL * 0.25) return d.vec4f()
  const shown = brightest * leftByPageCards(input.pos.xy)
  if (shown < LEVEL * 0.25) return d.vec4f()
  const dither = (screenNoise(input.pos.xy) - 0.5) * LEVEL * std.smoothstep(d.f32(0.0), LEVEL * 2.0, shown)
  const alpha = std.clamp(shown + dither, d.f32(0.0), d.f32(1.0))
  return d.vec4f(encoded.mul(alpha / brightest), alpha)
})

export default defineManifestMaterial({
  name: 'edge-light-glow',
  doubleSided: true,
  uniforms: { schema: EdgeLightUniforms, layout: glowLayout, initial: EDGE_LIGHT_UNIFORMS_DEFAULT },
  vertex,
  fragment,
})
