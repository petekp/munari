// Edge light face — the line on a card's outline and the glow just inside it,
// drawn over the card on its own vertices. The output is the share that
// screens the captured color to where the light's linear sum would put it.

import { EDGE_LOOK } from '@munari/core'
import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'

import { defineManifestMaterial, sampleSurface, srgbEotf, srgbOetf, surfaceLayout, surfaceRadiusMask } from '../author'
import { brightestOf, EDGE_LIGHT_UNIFORMS_DEFAULT, edgeLightLayout, EdgeLightUniforms, edgeShine, LEVEL } from './edgeLightAuthor'

// Stands in for the card's vertex stage: the runtime pairs the fragment with
// that stage, which passes the plane's uv at @location(0).
const vertex = tgpu.vertexFn({
  in: { position: d.location(0, d.vec3f), uv: d.location(1, d.vec2f) },
  out: { pos: d.builtin.position, uv: d.vec2f },
})((input) => {
  'use gpu'
  return { pos: surfaceLayout.$.frame.mvp.mul(d.vec4f(input.position, 1.0)), uv: input.uv }
})

const lightOnFace = tgpu.fn([d.vec2f, d.vec2f, d.vec4f], d.vec3f)((at, half, radii) => {
  'use gpu'
  const key = edgeLightLayout.$.u
  const shine = edgeShine(at, half, radii)
  const onLine = 1.0 - std.smoothstep(d.f32(EDGE_LOOK.lineSolid), d.f32(EDGE_LOOK.lineFaded), std.abs(shine.distance + d.f32(EDGE_LOOK.lineInset)))
  const line = onLine * (shine.wash * d.f32(EDGE_LOOK.lineWash) + shine.highlight * d.f32(EDGE_LOOK.lineHighlight) + d.f32(EDGE_LOOK.lineFloor) * key.power) * key.line
  const innerFall = d.f32(EDGE_LOOK.innerFall)
  const inside = std.exp(std.min(shine.softDistance, d.f32(0.0)) / innerFall) * std.smoothstep(d.f32(-EDGE_LOOK.leastMixRadius), -innerFall, shine.softDistance)
  return key.color.mul(line + inside * shine.highlight * d.f32(EDGE_LOOK.innerStrength) * key.innerGlow)
})

const fragment = tgpu.fragmentFn({ in: { uv: d.vec2f }, out: d.vec4f })((input) => {
  'use gpu'
  const frame = surfaceLayout.$.frame
  // Before the discard, which would leave the mask's derivatives undefined.
  const mask = surfaceRadiusMask(input.uv, frame.size, frame.radii)
  const capture = sampleSurface(input.uv)
  const at = d.vec2f(input.uv.x - 0.5, 0.5 - input.uv.y).mul(frame.size)
  const light = lightOnFace(at, frame.size.mul(0.5), frame.radii)
  const under = std.min(capture.xyz.add(srgbOetf(edgeLightLayout.$.u.body).mul(1.0 - capture.w)), d.vec3f(1.0))
  const lit = srgbOetf(std.min(srgbEotf(under).add(light), d.vec3f(1.0)))
  const share = std.clamp(lit.sub(under).div(std.max(d.vec3f(1.0).sub(under), d.vec3f(LEVEL))), d.vec3f(0.0), d.vec3f(1.0)).mul(mask)
  const brightest = brightestOf(share)
  if (brightest < LEVEL * 0.25) std.discard()
  return d.vec4f(share, brightest)
})

export default defineManifestMaterial({
  name: 'edge-light-face',
  uniforms: { schema: EdgeLightUniforms, layout: edgeLightLayout, initial: EDGE_LIGHT_UNIFORMS_DEFAULT },
  vertex,
  fragment,
})
