// Key ring — a thin ring around a card that is brightest where it faces the
// key light. It draws from the card's outline and the canvas's key, so it
// follows both with nothing measured by the page.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import { EffectFragmentIn, createMaterialUniformLayout, defineEffectMaterial, surfaceLayout } from '@petepetrash/munari-cli/author'

export const KeyRingUniforms = d.struct({
  color: d.vec3f,
  width: d.f32,
  gap: d.f32,
})

const layout = createMaterialUniformLayout(KeyRingUniforms)

const shade = tgpu.fn([EffectFragmentIn], d.vec4f)((ctx) => {
  'use gpu'
  const ring = layout.$.u
  const middle = ring.gap + ring.width * 0.5
  const cover = std.clamp(ring.width * 0.5 + 0.5 - std.abs(ctx.distance - middle), d.f32(0.0), d.f32(1.0))
  const toKey = std.normalize(surfaceLayout.$.frame.keyPos.xyz.sub(ctx.worldPos))
  const facing = std.max(std.dot(d.vec2f(ctx.outward.x, -ctx.outward.y), toKey.xy), d.f32(0.0))
  return d.vec4f(ring.color, cover * (facing * 0.85 + 0.15))
})

export default defineEffectMaterial({
  name: 'key-ring',
  uniforms: { schema: KeyRingUniforms, layout, initial: { color: [1, 0.72, 0.3], width: 3, gap: 5 } },
  shade,
})
