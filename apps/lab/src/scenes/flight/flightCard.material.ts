// Aerodynamic card bend, crumple wad displacement, gloss band, and facet
// shading for standalone Flight — compiled AOT to `flightCard.material.gen.ts`.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import {
  SurfaceFragmentIn,
  SurfaceVertexIn,
  SurfaceVertexOut,
  createMaterialUniformLayout,
  defineGpuMaterial,
} from '@petepetrash/munari-cli/author'

export const FlightAeroUniforms = d.struct({
  // [dirX, dirY, amp, reach]
  aeroPack: d.vec4f,
  // [grabX, grabY, gloss, flex]
  aeroGrab: d.vec4f,
  // [crush, seed, wadRadiusPx, 0]
  wad: d.vec4f,
})

const customLayout = createMaterialUniformLayout(FlightAeroUniforms)

const pleat = tgpu.fn([d.f32], d.f32)((phase) => {
  'use gpu'
  return std.abs(std.fract(phase) - 0.5) * 4 - 1
})

const displace = tgpu.fn([SurfaceVertexIn], SurfaceVertexOut)((input) => {
  'use gpu'
  const u = customLayout.$.u
  const crush = u.wad.x
  const dir = u.aeroPack.xy
  const amt = u.aeroPack.z * (1.0 - crush)
  const reach = std.max(u.aeroPack.w, 1.0)
  const grab = u.aeroGrab.xy

  const s = std.dot(input.position.xy.sub(grab), dir)
  const t = std.clamp(s / reach, -1.0, 1.0)
  const lead = std.max(t, 0.0)
  const bow = t * t + lead * 0.45 * lead
  const dzds = (amt * (t * 2.0 + lead * 0.9)) / reach
  const localNormal = std.normalize(d.vec3f(dir.mul(-dzds), 1.0))

  const p = d.vec3f(input.position.xy, input.position.z + amt * bow)

  if (crush <= 0) return SurfaceVertexOut({ position: p, localNormal })

  const seed = u.wad.y
  const wadR = u.wad.z
  // The capture can include a transparent apron outside the sheet. Its
  // UVs must stay inside the square before the mapping to a disc.
  const sheet = std.clamp(input.uv.mul(2).sub(1), d.vec2f(-1), d.vec2f(1))
  // The wad radius follows the short edge in CSS pixels. Using it on both
  // axes lets a wide card gather more times along its length.
  const span = std.max(1.0, wadR * 3)
  const paper = input.position.xy.div(span)
  const skew = std.sin(seed * 2.3) * 0.46
  const bend = std.abs(paper.y + paper.x * 0.27 + skew * 0.5)
  const across = pleat(paper.x + paper.y * skew + seed + bend * 0.53 + std.sin(paper.x * 3 + seed) * 0.13)
  const along = pleat(paper.y - paper.x * 0.44 - seed * 0.73 + across * 0.21)
  const strength = 0.61 + 0.19 * std.sin(paper.x * 2.6 - paper.y + seed)
  const pinch = std.max(0.0, 1 - std.abs(paper.x * 0.45 + paper.y + skew + across * 0.14) * 4)
  const crease = across * strength + along * (1 - strength) - pinch * 0.48
  const tuck = pleat(paper.y * 1.58 + paper.x * 1.21 + seed + along * 0.22)
  const compressed = std.mix(crease, tuck, crush * 0.32)
  const disc = sheet.mul(std.sqrt(d.vec2f(1).sub(sheet.yx.mul(sheet.yx).mul(0.5))))
  const radius = std.length(disc)
  const angle = radius * (2.52 + compressed * 0.28)
  const spread = std.sin(angle) / std.max(radius, 0.0001)
  const fold = d.vec3f(disc.mul(spread), std.cos(angle)).mul(wadR * (0.84 + compressed * 0.32))
  const bundle = d.vec3f(grab, 0).add(fold)
  const gathering = crush * (1 - crush) * 4
  const ridge = d.vec3f(along * 0.15, across * 0.12, crease * 0.64)
  const position = std.mix(p, bundle, crush).add(ridge.mul(gathering * wadR))
  return SurfaceVertexOut({ position, localNormal })
})

const shade = tgpu.fn([SurfaceFragmentIn], d.vec4f)((ctx) => {
  'use gpu'
  const u = customLayout.$.u
  const gloss = u.aeroGrab.z
  const flex = u.aeroGrab.w
  const crush = u.wad.x

  const L = std.normalize(d.vec3f(-0.45, 0.62, 0.65))
  const lz = std.max(L.z, d.f32(1e-4))

  const sw = std.max(std.dot(ctx.worldNormal, L), d.f32(1e-4))
  const band = std.pow(sw, d.f32(6.0)) - std.pow(lz, d.f32(6.0))
  const glossed = ctx.color.add(d.vec3f(gloss * band))

  const sl = std.max(std.dot(ctx.localNormal, L), d.f32(1e-4))
  const flexBand = std.pow(sl, d.f32(6.0)) - std.pow(lz, d.f32(6.0))
  // Multiply the bend's shading in: added light clips on a white card.
  const flexed = glossed.mul(std.min(1.0, flex * flexBand + 1.0))

  // Compute screen derivatives outside conditionals so WGSL derivative uniformity holds.
  const rawFacet = std.cross(std.dpdx(ctx.worldPos), std.dpdy(ctx.worldPos))
  const facetLen = std.length(rawFacet)
  const facet = std.select(
    d.vec3f(0.0, 0.0, 1.0),
    rawFacet.div(std.max(facetLen, 1e-6)),
    facetLen > 1e-6,
  )
  const fnSign = std.select(d.f32(-1.0), d.f32(1.0), facet.z + 1e-6 >= 0.0)
  const fnDir = facet.mul(fnSign)
  const light = std.max(std.dot(fnDir, L), 0.0)
  const folded = ctx.color.mul(0.33 + 0.97 * light)
  const shaded = std.mix(flexed, folded, std.smoothstep(0.0, 0.6, crush))

  return d.vec4f(shaded, ctx.alpha)
})

export default defineGpuMaterial({
  name: 'flight-card-aero',
  doubleSided: true,
  depthTest: true,
  depthWrite: true,
  uniforms: {
    schema: FlightAeroUniforms,
    layout: customLayout,
    initial: {
      aeroPack: [1, 0, 0, 1],
      aeroGrab: [0, 0, 0.5, 2.5],
      wad: [0, 0, 60, 0],
    },
    sampleValue: {
      aeroPack: [0.6, -0.8, 28, 180],
      aeroGrab: [-40, 20, 0.5, 2.5],
      wad: [0, 1.2, 60, 0],
    },
  },
  displace,
  shade,
})
