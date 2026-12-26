// Edge light glow — the light a card's edge throws on what is behind it,
// drawn on a plane that reaches `EDGE_LOOK.outerReach` past the card's box.
// The runtime hands it the plane from -1 to 1.

import { EDGE_LOOK } from '@munari/core'
import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'

import { defineManifestMaterial, srgbOetf, surfaceLayout } from '../author'
import { brightestOf, EDGE_LIGHT_UNIFORMS_DEFAULT, edgeLightLayout, EdgeLightUniforms, edgeShine, LEVEL } from './edgeLightAuthor'

const vertex = tgpu.vertexFn({
  in: { position: d.location(0, d.vec3f), uv: d.location(1, d.vec2f) },
  out: { pos: d.builtin.position, at: d.vec2f },
})((input) => {
  'use gpu'
  const frame = surfaceLayout.$.frame
  const place = input.position.xy.mul(frame.size.mul(0.5).add(d.f32(EDGE_LOOK.outerReach)))
  return { pos: frame.mvp.mul(d.vec4f(place, 0.0, 1.0)), at: d.vec2f(place.x, -place.y) }
})

const fragment = tgpu.fragmentFn({ in: { pos: d.builtin.position, at: d.vec2f }, out: d.vec4f })((input) => {
  'use gpu'
  const frame = surfaceLayout.$.frame
  const key = edgeLightLayout.$.u
  const shine = edgeShine(input.at, frame.size.mul(0.5), frame.radii)
  const away = std.max(shine.distance, d.f32(0.0))
  const near = std.exp(-away / d.f32(EDGE_LOOK.outerNearFall)) * d.f32(EDGE_LOOK.outerNear)
  const far = std.exp(-away / d.f32(EDGE_LOOK.outerFarFall)) * d.f32(EDGE_LOOK.outerFar)
  const ends = (1.0 - std.smoothstep(d.f32(EDGE_LOOK.outerFadeFrom), d.f32(EDGE_LOOK.outerReach), away)) * std.smoothstep(-1.5, -0.5, shine.distance)
  const light = std.clamp(key.color.mul(shine.highlight * shine.highlight * (near + far) * ends * key.outerGlow), d.vec3f(0.0), d.vec3f(1.0))
  const encoded = srgbOetf(light)
  const brightest = brightestOf(encoded)
  if (brightest < LEVEL * 0.25) std.discard()
  const noise = std.fract(std.fract(std.dot(std.floor(input.pos.xy), d.vec2f(0.06711056, 0.00583715))) * 52.9829189)
  const dither = (noise - 0.5) * LEVEL * std.smoothstep(d.f32(0.0), LEVEL * 2.0, brightest)
  const alpha = std.clamp(brightest + dither, d.f32(0.0), d.f32(1.0))
  return d.vec4f(encoded.mul(alpha / brightest), alpha)
})

export default defineManifestMaterial({
  name: 'edge-light-glow',
  doubleSided: true,
  uniforms: { schema: EdgeLightUniforms, layout: edgeLightLayout, initial: EDGE_LIGHT_UNIFORMS_DEFAULT },
  vertex,
  fragment,
})
