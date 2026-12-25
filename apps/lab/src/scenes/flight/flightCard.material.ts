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

const crumpleHash = tgpu.fn([d.vec2f], d.f32)((p2) => {
  'use gpu'
  return std.fract(std.sin(std.dot(p2, d.vec2f(127.1, 311.7))) * 43758.5453)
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

  let p = d.vec3f(input.position.xy, input.position.z + amt * bow)

  if (crush > 0.0) {
    const seed = u.wad.y
    const wadR = u.wad.z
    const at = input.uv
    const j = crumpleHash(at.add(seed))
    const lt = std.smoothstep(j * 0.42, 1.0, crush)
    // Vertices in one cell fold together, so the card creases in chunks. Separate per-vertex
    // directions look like confetti.
    const gridScale = d.vec2f(6.0, 3.0)
    const cell = std.floor(at.mul(gridScale)).div(gridScale)
    const cellDir = d.vec3f(
      crumpleHash(cell.add(seed + 1.3)) - 0.5,
      crumpleHash(cell.add(seed + 2.7)) - 0.5,
      crumpleHash(cell.add(seed + 4.1)) - 0.5,
    )
    const vertDir = d.vec3f(
      crumpleHash(at.add(seed + 8.2)) - 0.5,
      crumpleHash(at.add(seed + 9.6)) - 0.5,
      crumpleHash(at.add(seed + 11.4)) - 0.5,
    )
    const dirn = std.normalize(std.mix(cellDir, vertDir, 0.35).add(d.vec3f(1e-4)))
    const rr = (crumpleHash(cell.add(seed + 6.9)) * 0.65 + 0.35) * wadR
    const wadXy = grab.add(p.xy.sub(grab).mul(0.13))
    const wadP = d.vec3f(wadXy.x, wadXy.y, 0.0).add(dirn.mul(rr))
    const bulge = std.sin(lt * 3.14159265) * 0.35 * wadR
    const bulged = wadP.add(dirn.mul(bulge))
    p = std.mix(p, bulged, lt)
  }

  return SurfaceVertexOut({ position: p, localNormal })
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

  const sl = std.max(std.dot(std.normalize(ctx.localNormal), L), d.f32(1e-4))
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
  const sf = std.max(std.dot(fnDir, L), d.f32(1e-4))
  const facetBand = std.pow(sf, d.f32(2.0)) - std.pow(lz, d.f32(2.0))
  const k = std.clamp(crush * 1.6, 0.0, 1.0)
  const crumpleFactor = std.clamp(k * 1.1 * facetBand + 1.0, 0.35, 1.0)
  const shaded = std.select(flexed, flexed.mul(crumpleFactor), crush > 0.003)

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
