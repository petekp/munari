// Effect author — the shader of an effect a page draws beside its card.
//
// The law: the author's `shade` returns straight linear color for a point near
// the card, and this wrapper alone encodes, premultiplies and fades it, so an
// effect cannot skip the fade that keeps the first and last frames equal to the page.
//
// Ownership: `author.ts` owns the frame, the capture and the color encoding, and
// re-exports this module; `gpu/customEffectDraw.ts` in packages/react draws the result.

import tgpu, { type TgpuFn } from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import { ALPHA_DISCARD_FLOOR, sampleSurfaceLinear, srgbOetf, surfaceLayout, type MaterialDefinition, type MaterialUniformDefinition } from './author'
import { surfaceCardOutline } from './finishReliefAuthor'

/** What an effect's `shade` gets for one point on or around the card. */
export const EffectFragmentIn = d.struct({
  /** CSS px from the card's center, y down. */
  at: d.vec2f,
  /** CSS px from the card's rounded outline, negative inside. */
  distance: d.f32,
  /** The unit direction out of the card at the nearest point of the outline, y down. */
  outward: d.vec2f,
  worldPos: d.vec3f,
  screenPos: d.vec4f,
  /** The captured picture here, straight linear RGB. Its alpha is 0 outside the card. */
  color: d.vec3f,
  alpha: d.f32,
})

export type EffectShadeFn = TgpuFn<(ctx: typeof EffectFragmentIn) => d.Vec4f>

export interface EffectMaterialDefinition<TSchema extends d.AnyWgslStruct = d.AnyWgslStruct> {
  readonly name: string
  /** Set true when the look changes with `frame.camera.z`, the time, so the canvas keeps drawing. */
  readonly animated?: boolean
  readonly uniforms?: MaterialUniformDefinition<TSchema>
  readonly shade: EffectShadeFn
}

/**
 * The shader of a `defineSurfaceEffect`. `shade` returns straight linear RGB and alpha for a point on or around the
 * card, and Munari encodes it and fades it with the card's lift and landing.
 */
export function defineEffectMaterial<TSchema extends d.AnyWgslStruct>(def: EffectMaterialDefinition<TSchema>): MaterialDefinition<TSchema> {
  const { shade } = def
  const vertex = tgpu.vertexFn({
    in: { position: d.location(0, d.vec3f), uv: d.location(1, d.vec2f) },
    out: { pos: d.builtin.position, uv: d.vec2f, worldPos: d.vec3f },
  })((input) => {
    'use gpu'
    const frame = surfaceLayout.$.frame
    return {
      pos: frame.mvp.mul(d.vec4f(input.position, 1.0)),
      uv: input.uv,
      worldPos: frame.modelWorld.mul(d.vec4f(input.position, 1.0)).xyz,
    }
  })
  const fragment = tgpu.fragmentFn({
    in: { pos: d.builtin.position, uv: d.vec2f, worldPos: d.vec3f },
    out: d.vec4f,
  })((input) => {
    'use gpu'
    const frame = surfaceLayout.$.frame
    const at = d.vec2f(input.uv.x - 0.5, 0.5 - input.uv.y).mul(frame.size)
    const outline = surfaceCardOutline(at, frame.size.mul(0.5), frame.radii, 0.0)
    const picture = sampleSurfaceLinear(input.uv)
    const shaded = shade(EffectFragmentIn({
      at,
      distance: outline.x,
      outward: outline.yz,
      worldPos: input.worldPos,
      screenPos: input.pos,
      color: picture.rgb,
      alpha: std.select(picture.a, d.f32(0.0), outline.x > 0.0),
    }))
    const alpha = std.clamp(shaded.w, d.f32(0.0), d.f32(1.0)) * frame.paintOrigin.z
    if (alpha < ALPHA_DISCARD_FLOOR) std.discard()
    return d.vec4f(srgbOetf(std.clamp(shaded.xyz, d.vec3f(0.0), d.vec3f(1.0))).mul(alpha), alpha)
  })
  return { name: def.name, sampleViewFormat: 'rgba8unorm', doubleSided: true, animated: def.animated, uniforms: def.uniforms, vertex, fragment }
}
