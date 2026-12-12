// Refraction sheet material — leaving page, arriving DOM through a growing
// drop meniscus, chromatic dispersion, and Schlick Fresnel room reflections
// compiled AOT to WGSL for `@petepetrash/munari/gpu`.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import { ALPHA_DISCARD_FLOOR, applyCornerMask, srgbEotf, srgbOetf, surfaceCornerMask, surfaceLayout, surfaceTextureUv } from '@petepetrash/munari-cli/author'

export const RefractionUniformsSchema = d.struct({
  // [relief, transmission, zoom, rounding]
  crossing: d.vec4f,
  // [hasIncoming, dispersion, apertureFloor, apertureCeil]
  apertureA: d.vec4f,
  // [apertureInk, apertureGamma, apertureOvershoot, apertureEdge]
  apertureB: d.vec4f,
  // [bendTaper, rimPx, heightPx, ior]
  dropA: d.vec4f,
  // [refractPx, reflect, roomBand, roomWidth]
  roomA: d.vec4f,
  // [rim, rimPow, fresPow, 0]
  roomB: d.vec4f,
  // [texelX, texelY, spreadTexelX, spreadTexelY]
  texels: d.vec4f,
  // The arriving Surface's `boxRect()`: [left, top, width, height] in its texture.
  incomingBox: d.vec4f,
})

const extraLayout = tgpu
  .bindGroupLayout({
    u: { uniform: RefractionUniformsSchema },
    incomingSamp: { sampler: 'filtering' },
    incomingTex: { texture: d.texture2d(d.f32) },
    fieldSamp: { sampler: 'filtering' },
    inkTex: { texture: d.texture2d(d.f32) },
    spreadTex: { texture: d.texture2d(d.f32) },
  })
  .$idx(1)

const roundedUv = tgpu.fn([d.vec2f, d.vec2f, d.f32], d.vec2f)((at, texel, rounding) => {
  'use gpu'
  const t = at.div(texel).sub(d.vec2f(0.5))
  const i = std.floor(t)
  const f = t.sub(i)
  const eased = f.mul(f).mul(d.vec2f(3.0).sub(f.mul(2.0)))
  return i.add(d.vec2f(0.5)).add(std.mix(f, eased, rounding)).mul(texel)
})

const sampleInkSpread = tgpu.fn([d.vec2f], d.f32)((at) => {
  'use gpu'
  const u = extraLayout.$.u
  const atFlip = d.vec2f(
    std.clamp(at.x, d.f32(0.0), d.f32(1.0)),
    1.0 - std.clamp(at.y, d.f32(0.0), d.f32(1.0)),
  )
  const inkSample = std.textureSampleLevel(extraLayout.$.inkTex, extraLayout.$.fieldSamp, atFlip, d.f32(0.0))
  const floorVal = u.apertureA.z
  const ceilVal = u.apertureA.w
  const ink = std.clamp((inkSample.x - floorVal) / std.max(ceilVal - floorVal, d.f32(1e-4)), d.f32(0.0), d.f32(1.0))

  const su = roundedUv(at, u.texels.zw, u.crossing.w)
  const suFlip = d.vec2f(
    std.clamp(su.x, d.f32(0.0), d.f32(1.0)),
    1.0 - std.clamp(su.y, d.f32(0.0), d.f32(1.0)),
  )
  const shSample = std.textureSampleLevel(extraLayout.$.spreadTex, extraLayout.$.fieldSamp, suFlip, d.f32(0.0))
  const spread = 0.5 + 0.5 * (shSample.x - shSample.y)
  const mixed = std.mix(spread, ink, u.apertureB.x)
  return std.pow(std.max(mixed, d.f32(0.0)), u.apertureB.y)
})

// Both captures are sampled as stored, sRGB-encoded and premultiplied, and
// decoded to linear at the sample, as `decodeSurfaceColor` does for the TSL
// sheet (decisions.md #5). The reveal seam, the room and the rim then mix in
// linear light, and the sheet encodes its composite once.
const decoded = tgpu.fn([d.vec4f], d.vec4f)((encoded) => {
  'use gpu'
  return d.vec4f(srgbEotf(encoded.xyz), encoded.w)
})

const sampleOutgoing = tgpu.fn([d.vec2f], d.vec4f)((uv) => {
  'use gpu'
  return decoded(std.textureSampleLevel(
    surfaceLayout.$.tex,
    surfaceLayout.$.samp,
    surfaceTextureUv(std.clamp(uv, d.vec2f(0.0), d.vec2f(1.0))),
    d.f32(0.0),
  ))
})

const sampleIncoming = tgpu.fn([d.vec2f], d.vec4f)((uv) => {
  'use gpu'
  const box = extraLayout.$.u.incomingBox
  const inBox = d.vec2f(std.clamp(uv.x, d.f32(0.0), d.f32(1.0)), 1.0 - std.clamp(uv.y, d.f32(0.0), d.f32(1.0)))
  return decoded(std.textureSampleLevel(
    extraLayout.$.incomingTex,
    extraLayout.$.incomingSamp,
    box.xy.add(inBox.mul(box.zw)),
    d.f32(0.0),
  ))
})

const vertex = tgpu.vertexFn({
  in: { position: d.location(0, d.vec3f), uv: d.location(1, d.vec2f) },
  out: { pos: d.builtin.position, uv: d.vec2f },
})((input) => {
  'use gpu'
  return {
    pos: surfaceLayout.$.frame.mvp.mul(d.vec4f(input.position, 1.0)),
    uv: input.uv,
  }
})

const fragment = tgpu.fragmentFn({
  in: { uv: d.vec2f },
  out: d.vec4f,
})((input) => {
  'use gpu'
  const u = extraLayout.$.u
  const vUv = input.uv

  const relief = u.crossing.x
  const transmission = u.crossing.y
  const zoom = std.max(u.crossing.z, d.f32(1e-4))
  const hasIncoming = u.apertureA.x
  const dispersion = u.apertureA.y
  const overshoot = u.apertureB.z
  const apertureEdge = u.apertureB.w
  const bendTaper = std.max(u.dropA.x, d.f32(1e-3))
  const rimPx = std.max(u.dropA.y, d.f32(0.5))
  const heightPx = u.dropA.z
  const ior = std.max(u.dropA.w, d.f32(1.0))
  const refractPx = u.roomA.x
  const reflectW = u.roomA.y
  const roomBand = u.roomA.z
  const roomWidth = std.max(u.roomA.w, d.f32(1e-3))
  const rimW = u.roomB.x
  const rimPow = u.roomB.y
  const fresPow = u.roomB.z
  const texel = u.texels.xy
  const spreadTexel = u.texels.zw

  const outgoing = sampleOutgoing(vUv)

  // Compute aperture in uniform control flow so `fwidth(field)` is exact.
  const field = sampleInkSpread(vUv)
  const edge = std.mix(d.f32(1.0) + overshoot, -overshoot, transmission)
  const seamW = std.clamp(std.fwidth(field) * apertureEdge, d.f32(1e-5), overshoot * 0.5)
  const reveal = std.smoothstep(edge - seamW, edge + seamW, field)

  const stepPx = spreadTexel.div(std.max(texel, d.vec2f(1e-6)))
  const gx = sampleInkSpread(vUv.add(d.vec2f(spreadTexel.x, 0.0))) - sampleInkSpread(vUv.sub(d.vec2f(spreadTexel.x, 0.0)))
  const gy = sampleInkSpread(vUv.add(d.vec2f(0.0, spreadTexel.y))) - sampleInkSpread(vUv.sub(d.vec2f(0.0, spreadTexel.y)))
  const gPx = d.vec2f(gx / (stepPx.x * 2.0), gy / (stepPx.y * 2.0))
  const gm = std.max(std.length(gPx), d.f32(1e-6))
  const gdir = gPx.div(gm)
  const dist = (field - edge) / gm

  const uu = std.exp(-std.max(dist, d.f32(0.0)) / rimPx)
  const fill = std.sqrt(std.max(d.f32(1.0) - uu, d.f32(0.0)))
  const dhdd = (heightPx * relief * uu) / (rimPx * 2.0 * std.max(fill, d.f32(0.06)))
  const lip = std.smoothstep(d.f32(0.0), d.f32(1.5), dist)
  const toEdgePx = std.min(vUv, d.vec2f(1.0).sub(vUv)).div(std.max(texel, d.vec2f(1e-6)))
  const taper = std.smoothstep(d.f32(0.0), bendTaper, std.min(toEdgePx.x, toEdgePx.y))

  const n = std.normalize(d.vec3f(gdir.mul(-dhdd * lip * taper), d.f32(1.0)))

  const base = vUv.sub(d.vec2f(0.5)).div(zoom).add(d.vec2f(0.5))
  const refr = std.refract(d.vec3f(0.0, 0.0, -1.0), n, d.f32(1.0) / ior)
  const bend = refr.xy.mul(refractPx).mul(texel)

  const mid = sampleIncoming(std.clamp(base.add(bend), d.vec2f(0.0), d.vec2f(1.0)))
  const red = sampleIncoming(std.clamp(base.add(bend.mul(1.0 + dispersion)), d.vec2f(0.0), d.vec2f(1.0))).x
  const blue = sampleIncoming(std.clamp(base.add(bend.mul(1.0 - dispersion)), d.vec2f(0.0), d.vec2f(1.0))).z
  const arriving = d.vec4f(red, mid.y, blue, mid.w)

  const incoming = std.mix(outgoing, arriving, hasIncoming)
  const c = std.mix(outgoing, incoming, reveal)

  const f0 = d.f32(0.05)
  const fres = f0 + (1.0 - f0) * std.pow(std.clamp(d.f32(1.0) - n.z, d.f32(1e-4), d.f32(1.0)), fresPow)
  const fresR = (fres - f0) / (1.0 - f0)
  const refl = std.reflect(d.vec3f(0.0, 0.0, -1.0), n)
  const qb = (refl.y - roomBand) / roomWidth
  const roomTop = std.mix(d.f32(0.35), d.f32(3.0), std.exp(-(qb * qb)))
  const room = std.mix(roomTop, d.f32(0.08), std.smoothstep(d.f32(0.05), d.f32(0.7), -refl.y))
  const wR = std.clamp(fresR * reflectW, d.f32(0.0), d.f32(1.0))
  const mirrored = std.mix(c.xyz, d.vec3f(room * c.w), wR)

  const wRim = std.clamp(std.pow(std.clamp(d.f32(1.0) - n.z, d.f32(1e-4), d.f32(1.0)), rimPow) * rimW, d.f32(0.0), d.f32(1.0))
  const rimmed = std.mix(mirrored, d.vec3f(c.w), wRim)

  const rMask = surfaceCornerMask(vUv)

  const encoded = srgbOetf(std.clamp(rimmed, d.vec3f(0.0), d.vec3f(c.w)))
  const covered = applyCornerMask(d.vec4f(encoded, c.w), rMask)
  if (covered.w < ALPHA_DISCARD_FLOOR) std.discard()
  return covered
})

export default {
  name: 'refraction-sheet',
  sampleViewFormat: 'rgba8unorm' as const,
  depthTest: false,
  depthWrite: false,
  uniforms: {
    schema: RefractionUniformsSchema,
    layout: extraLayout,
    initial: {
      crossing: [0, 0, 1, 1],
      apertureA: [0, 0.12, 0.156, 0.255],
      apertureB: [0, 0.48, 0.23, 8],
      dropA: [34, 40, 40, 2],
      roomA: [26, 1, 0.86, 1],
      roomB: [0.58, 16, 2, 0],
      texels: [1 / 560, 1 / 420, 1 / 11, 1 / 8],
      incomingBox: [0, 0, 1, 1],
    },
  },
  vertex,
  fragment,
}
