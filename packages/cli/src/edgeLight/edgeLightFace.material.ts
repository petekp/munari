// Edge light face — the line on a card's outline and the glow just inside it,
// drawn over the card on its own vertices. The output is the share that
// screens the captured color to where the light's linear sum would put it.

import { EDGE_LOOK } from '@munari/core'
import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'

import { defineManifestMaterial, srgbEotf, srgbOetf, surfaceEdgeMask, surfaceLayout, surfaceTextureUv } from '../author'
import { surfaceCardOutline } from '../finishReliefAuthor'
import { brightestOf, EDGE_LIGHT_UNIFORMS_DEFAULT, edgeLightLayout, EdgeLightUniforms, edgeShineFromOutline, LEVEL } from './edgeLightAuthor'

const solidFrame = tgpu['~unstable'].rawCodeSnippet('solidFrame', d.bool, 'constant', false)

// Stands in for the card's vertex stage: the runtime pairs the fragment with
// that stage, which passes the plane's uv at @location(0).
const vertex = tgpu.vertexFn({
  in: { position: d.location(0, d.vec3f), uv: d.location(1, d.vec2f) },
  out: { pos: d.builtin.position, uv: d.vec2f },
})((input) => {
  'use gpu'
  return { pos: surfaceLayout.$.frame.mvp.mul(d.vec4f(input.position, 1.0)), uv: input.uv }
})

const lightOnFace = tgpu.fn([d.vec2f, d.vec2f, d.vec4f, d.vec3f], d.vec3f)((at, half, radii, drawn) => {
  'use gpu'
  const key = edgeLightLayout.$.u
  const shine = edgeShineFromOutline(at, half, radii, drawn)
  const onLine = 1.0 - std.smoothstep(d.f32(EDGE_LOOK.lineSolid), d.f32(EDGE_LOOK.lineFaded), std.abs(shine.distance + d.f32(EDGE_LOOK.lineInset)))
  const line = onLine * (shine.wash * d.f32(EDGE_LOOK.lineWash) + shine.highlight * d.f32(EDGE_LOOK.lineHighlight) + d.f32(EDGE_LOOK.lineFloor) * key.power) * key.line
  const innerFall = d.f32(EDGE_LOOK.innerFall)
  const inside = std.exp(std.min(shine.softDistance, d.f32(0.0)) / innerFall) * std.smoothstep(d.f32(-EDGE_LOOK.leastMixRadius), -innerFall, shine.softDistance)
  return key.color.mul(line + inside * shine.highlight * d.f32(EDGE_LOOK.innerStrength) * key.innerGlow)
})

const fragment = tgpu.fragmentFn({ in: { uv: d.vec2f }, out: d.vec4f })((input) => {
  'use gpu'
  const frame = surfaceLayout.$.frame
  // Derivatives must run on the clamped coordinate before branch/discard so mip selection matches sampleSurface.
  const mask = surfaceEdgeMask(input.uv)
  const cut = solidFrame.$ && frame.uvRect.x === 0.0 && frame.uvRect.y === 0.0
  const reach = std.select(d.vec2f(0.0), std.fwidth(input.uv), cut)
  const texel = d.vec2f(0.5).div(d.vec2f(std.textureDimensions(surfaceLayout.$.tex)).mul(frame._r1.zw))
  const inset = std.min(std.max(texel, reach.mul(0.5)), d.vec2f(0.5))
  const sampleUv = std.select(input.uv, std.clamp(input.uv, inset, d.vec2f(1.0).sub(inset)), cut)
  const uvDx = std.dpdx(sampleUv)
  const uvDy = std.dpdy(sampleUv)
  const at = d.vec2f(input.uv.x - 0.5, 0.5 - input.uv.y).mul(frame.size)
  const half = frame.size.mul(0.5)
  const drawn = surfaceCardOutline(at, half, frame.radii, 0.0)
  // Both onLine and inside are identically 0 when drawn.x < -leastMixRadius (-14 px).
  if (drawn.x < d.f32(-EDGE_LOOK.leastMixRadius)) std.discard()
  const light = lightOnFace(at, half, frame.radii, drawn)
  const gradScale = d.vec2f(frame._r1.z, -frame._r1.w)
  const rawSample = std.textureSampleGrad(surfaceLayout.$.tex, surfaceLayout.$.samp, surfaceTextureUv(sampleUv), uvDx.mul(gradScale), uvDy.mul(gradScale))
  const inside = input.uv.x >= -reach.x && input.uv.x <= 1.0 + reach.x && input.uv.y >= -reach.y && input.uv.y <= 1.0 + reach.y
  const capture = std.select(d.vec4f(0.0), rawSample, inside)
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
