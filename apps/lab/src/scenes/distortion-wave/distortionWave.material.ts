// Wave material — a clipped lens, flowing OKLab color band, and lingering edge
// light ported to TypeGPU for `@petepetrash/munari/gpu`.
// Adapted from distortion-wave 0.2.0; public/licenses/distortion-wave.txt carries its MIT license.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import { ALPHA_DISCARD_FLOOR, srgbOetf, surfaceLayout, surfaceTextureUv } from '@petepetrash/munari-cli/author'

export const WaveUniformsSchema = d.struct({
  // [width, height, originX, originY]
  sizeOrigin: d.vec4f,
  // [bgR, bgG, bgB, radius]
  bgRadius: d.vec4f,
  // [visibility, content, light, sampled]
  flagsA: d.vec4f,
  // [paired, incoming, incomingReady, pixelRatio]
  flagsB: d.vec4f,
  // [scale, ring, amplitude, lensWidth]
  motionA: d.vec4f,
  // [aberration, lead, tail, rimWidth]
  motionB: d.vec4f,
  // [rimSoftness, seam, time, tilt]
  motionC: d.vec4f,
  // [squash, spine, front, swell]
  motionD: d.vec4f,
  // [energy, pull, pullX, pullY]
  motionE: d.vec4f,
  // [glow, rim, clear, hairClear]
  motionF: d.vec4f,
  // [launched, paletteCount, 0, 0]
  motionG: d.vec4f,
  // Padded OKLab palette stops (L, a, b, 0)
  pal0: d.vec4f,
  pal1: d.vec4f,
  pal2: d.vec4f,
  pal3: d.vec4f,
  pal4: d.vec4f,
  pal5: d.vec4f,
})

const extraLayout = tgpu
  .bindGroupLayout({
    u: { uniform: WaveUniformsSchema },
    incomingSamp: { sampler: 'filtering' },
    incomingTex: { texture: d.texture2d(d.f32) },
  })
  .$idx(1)

const distanceFromEdge = tgpu.fn([d.vec2f, d.vec2f, d.f32], d.f32)((position, half, corner) => {
  'use gpu'
  const box = std.abs(position).sub(half).add(corner)
  return std.length(std.max(box, d.vec2f(0.0))) + std.min(std.max(box.x, box.y), d.f32(0.0)) - corner
})

const sampleOutgoing = tgpu.fn([d.vec2f], d.vec4f)((uv) => {
  'use gpu'
  return std.textureSampleLevel(
    surfaceLayout.$.tex,
    surfaceLayout.$.samp,
    surfaceTextureUv(std.clamp(uv, d.vec2f(0.0), d.vec2f(1.0))),
    d.f32(0.0),
  )
})

const sampleIncoming = tgpu.fn([d.vec2f], d.vec4f)((uv) => {
  'use gpu'
  return std.textureSampleLevel(
    extraLayout.$.incomingTex,
    extraLayout.$.incomingSamp,
    d.vec2f(std.clamp(uv.x, d.f32(0.0), d.f32(1.0)), 1.0 - std.clamp(uv.y, d.f32(0.0), d.f32(1.0))),
    d.f32(0.0),
  )
})

const paletteStop = tgpu.fn([d.u32], d.vec3f)((idx) => {
  'use gpu'
  const u = extraLayout.$.u
  let out = u.pal0.xyz
  if (idx === d.u32(1)) out = u.pal1.xyz
  else if (idx === d.u32(2)) out = u.pal2.xyz
  else if (idx === d.u32(3)) out = u.pal3.xyz
  else if (idx === d.u32(4)) out = u.pal4.xyz
  else if (idx === d.u32(5)) out = u.pal5.xyz
  return out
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
  const at = input.uv
  const size = std.max(u.sizeOrigin.xy, d.vec2f(1.0))
  const origin = u.sizeOrigin.zw
  const background = u.bgRadius.xyz
  const radius = u.bgRadius.w
  const visibility = u.flagsA.x
  const content = u.flagsA.y
  const light = u.flagsA.z
  const sampled = u.flagsA.w
  const paired = u.flagsB.x
  const incoming = u.flagsB.y
  const incomingReady = u.flagsB.z
  const pixelRatio = std.max(u.flagsB.w, d.f32(1.0))

  const scale = std.max(u.motionA.x, d.f32(0.05))
  const ring = u.motionA.y
  const amplitude = u.motionA.z
  const lensWidth = std.max(u.motionA.w, d.f32(1.0))
  const aberration = u.motionB.x
  const lead = std.max(u.motionB.y, d.f32(1.0))
  const tail = std.max(u.motionB.z, d.f32(1.0))
  const rimWidth = std.max(u.motionB.w, d.f32(1.0))
  const rimSoftness = std.max(u.motionC.x, d.f32(1.0))
  const seam = std.max(u.motionC.y, d.f32(1.0))
  const time = u.motionC.z
  const tilt = u.motionC.w
  const squash = u.motionD.x
  const spine = u.motionD.y
  const front = u.motionD.z
  const swell = u.motionD.w
  const energy = u.motionE.x
  const pull = u.motionE.y
  const pullOrigin = u.motionE.zw
  const glow = u.motionF.x
  const rim = u.motionF.y
  const clear = u.motionF.z
  const hairClear = u.motionF.w
  const launched = u.motionG.x
  const paletteCount = std.max(u.motionG.y, d.f32(1.0))

  const point = d.vec2f(at.x, 1.0 - at.y).mul(size)
  const offset = point.sub(origin)
  const cosine = std.cos(tilt)
  const sine = std.sin(tilt)
  const q = d.vec2f(
    cosine * offset.x + sine * offset.y,
    cosine * offset.y - sine * offset.x,
  )
  const mx = q.x * squash
  const v = d.vec2f(std.max(std.abs(mx) - spine, d.f32(0.0)), q.y)
  const distance = std.max(std.length(v), d.f32(0.001))
  const gradient = d.vec2f(v.x * std.sign(q.x) * squash, v.y).div(distance)
  const gain = std.max(std.length(gradient), d.f32(0.001))
  const normal = d
    .vec2f(
      cosine * gradient.x - sine * gradient.y,
      sine * gradient.x + cosine * gradient.y,
    )
    .div(gain)

  const angle = std.atan2(q.y, q.x)
  const wobble =
    std.sin(angle * 3.0 + time * 1.3) * 0.5 +
    std.sin(angle * 5.0 - time * 0.9 + 2.1) * 0.3 +
    std.sin(angle * 2.0 + time * 2.0) * 0.2
  const dWave = (distance - front) / gain + swell * wobble
  const lensDenom = lensWidth * std.select(d.f32(1.6), d.f32(0.8), dWave > 0.0)
  const lensRatio = std.abs(dWave) / lensDenom
  const lens = std.exp(-(lensRatio * lensRatio))

  const half = size.mul(0.5)
  const center = point.sub(half)
  const corner = std.min(radius, std.min(half.x, half.y))
  const sd = distanceFromEdge(center, half, corner)
  const mask = std.clamp(d.f32(0.5) - sd * pixelRatio, d.f32(0.0), d.f32(1.0))

  const fromPull = point.sub(pullOrigin)
  const pullDistance = std.length(fromPull)
  const pullWidth = std.max(lensWidth * 2.2, d.f32(28.0))
  const edgeHold = std.smoothstep(d.f32(0.0), std.min(half.x, half.y) * 0.5, -sd)
  const flexEdge = std.select(d.f32(0.0), d.f32(1.0), radius > 0.0)
  const pullRatio = pullDistance / pullWidth
  const pullWeight = pull * std.exp(-(pullRatio * pullRatio)) * std.mix(edgeHold, d.f32(1.0), flexEdge)
  const pullOffset = fromPull.div(std.max(pullDistance, pullWidth * 0.25)).mul(pullWeight)
  const outlineOffset = pullOffset.mul(flexEdge)
  const pulledCenter = center.add(outlineOffset)
  const bentEdge = std.max(sd, distanceFromEdge(pulledCenter, half, corner))
  const bentMask = std.clamp(d.f32(0.5) - bentEdge * pixelRatio, d.f32(0.0), d.f32(1.0))

  const rimRefraction = std.smoothstep(d.f32(1.0), d.f32(12.0), -bentEdge)
  const refraction = std.mix(d.f32(1.0), rimRefraction, paired)
  const bulge = normal.mul(energy * amplitude * lens * refraction)
  const sampleOffset = pullOffset.sub(bulge)
  const sampleAt = at.add(d.vec2f(sampleOffset.x, -sampleOffset.y).div(size))
  const split = d.vec2f(bulge.x, -bulge.y).div(size).mul(aberration * 0.5)

  const redAt = std.clamp(sampleAt.add(split), d.vec2f(0.0), d.vec2f(1.0))
  const greenAt = std.clamp(sampleAt, d.vec2f(0.0), d.vec2f(1.0))
  const blueAt = std.clamp(sampleAt.sub(split), d.vec2f(0.0), d.vec2f(1.0))
  const baseAt = std.clamp(
    at.add(d.vec2f(outlineOffset.x, -outlineOffset.y).div(size)),
    d.vec2f(0.0),
    d.vec2f(1.0),
  )

  const boxEdge = std.max(std.abs(center.x) - half.x, std.abs(center.y) - half.y)
  const cropEdge = std.abs(pulledCenter).sub(half)
  const backdrop = std.select(
    std.smoothstep(d.f32(0.0), d.f32(1.0) / pixelRatio, std.max(cropEdge.x, cropEdge.y)),
    d.f32(1.0),
    boxEdge > 0.0,
  )
  const waveCover = std.mix(d.f32(1.0), std.smoothstep(-seam, seam, dWave), launched) * content
  const edgeRetreat = (bentEdge - sd) * pixelRatio
  const backdropHold = (1.0 - bentMask) * std.smoothstep(d.f32(0.0), d.f32(1.0), edgeRetreat) * content
  const incomingCover =
    (1.0 - waveCover) *
    content *
    paired *
    incoming *
    incomingReady *
    std.smoothstep(d.f32(0.0), d.f32(0.75), pull * pixelRatio)
  const gapCover = std.max(backdropHold - waveCover - incomingCover, d.f32(0.0))
  const cover = waveCover + incomingCover + gapCover

  let originalColor = d.vec4f(0.0)
  let refractedColor = d.vec3f(0.0)
  let incomingColor = d.vec3f(0.0)

  if (sampled > 0.0) {
    originalColor = sampleOutgoing(baseAt)
    if (content > 0.0) {
      refractedColor = d.vec3f(
        sampleOutgoing(redAt).x,
        sampleOutgoing(greenAt).y,
        sampleOutgoing(blueAt).z,
      )
      if (incomingCover > 0.0) {
        const incBase = sampleIncoming(baseAt).xyz
        const incShift = d.vec3f(
          sampleIncoming(redAt).x,
          sampleIncoming(greenAt).y,
          sampleIncoming(blueAt).z,
        )
        incomingColor = std.mix(incBase, incShift, mask)
      }
    }
  }

  const outgoing = std.mix(originalColor.xyz, refractedColor, mask)
  const oldColor = std
    .mix(outgoing, background, backdrop)
    .mul(waveCover)
    .add(std.mix(incomingColor, background, backdrop).mul(incomingCover))
    .add(background.mul(gapCover))

  const inset = std.max(-bentEdge, d.f32(0.0))
  const lobes = std.sin(angle * 2.0 + time * 1.4) * std.cos(angle - time * 0.6 + 0.8) * 0.5 + 0.5
  const aheadRatio = std.abs(dWave) / lead
  const ahead = std.exp(-(aheadRatio * aheadRatio) * 4.5)
  const behindNorm = std.clamp(-dWave / (tail * std.mix(d.f32(0.55), d.f32(1.35), lobes)), d.f32(0.0), d.f32(1.0))
  const behind = std.pow(1.0 - behindNorm, d.f32(2.4))
  const band = std.select(behind, ahead, dWave >= 0.0) * glow * std.mix(d.f32(0.9), d.f32(0.75), ring)

  const around = std.atan2(center.y / size.y, center.x / size.x)
  const lumps = std.sin(around * 3.0 + time * 0.7) * 0.5 + std.sin(around * 5.0 - time * 1.2 + 2.0) * 0.3
  const thickness = std.max(d.f32(1.0) + lumps * 0.55, d.f32(0.15))
  const reached = 1.0 - std.smoothstep(-lead * 0.6, lead * 0.4, dWave)
  const kept = std.smoothstep(-rimSoftness, rimSoftness, dWave + (front - clear) / gain)
  const edgeRatio = inset / (rimWidth * thickness)
  const edgeLight = std.exp(-(edgeRatio * edgeRatio)) * reached * kept * rim
  const hair =
    (1.0 - std.smoothstep(d.f32(0.75), d.f32(1.55), inset)) *
    reached *
    std.smoothstep(-rimSoftness, rimSoftness, dWave + (front - hairClear) / gain) *
    rim *
    0.85 *
    bentMask *
    light

  const alpha =
    std.clamp(d.f32(1.0) - (1.0 - band) * (1.0 - edgeLight), d.f32(0.0), d.f32(0.94)) *
    bentMask *
    light

  const flow = angle / (Math.PI * 2) + time * 0.12 + (dWave * 0.0016) / scale + 0.6
  const phase = std.fract(flow) * paletteCount
  const pCountU = std.max(d.u32(paletteCount), d.u32(1))
  const idx0 = d.u32(std.floor(phase)) % pCountU
  const idx1 = (idx0 + d.u32(1)) % pCountU
  const lab = std.mix(paletteStop(idx0), paletteStop(idx1), std.smoothstep(d.f32(0.0), d.f32(1.0), std.fract(phase)))

  const lBoostRatio = std.abs(dWave - scale * 28.0) / (scale * 48.0)
  const lShadeRatio = std.abs(dWave + scale * 90.0) / (scale * 70.0)
  const lightness =
    lab.x +
    std.exp(-(lBoostRatio * lBoostRatio)) * 0.1 -
    std.exp(-(lShadeRatio * lShadeRatio)) * 0.12
  const pearlRatio = std.abs(dWave + scale * 6.0) / std.max(scale * 24.0, d.f32(3.0))
  const pearl = std.exp(-(pearlRatio * pearlRatio)) * 0.65
  const shaded = std.mix(d.vec3f(lightness, lab.y * 1.2, lab.z * 1.2), d.vec3f(0.985, 0.0, 0.0), pearl)

  const l = shaded.x + shaded.y * 0.3963377774 + shaded.z * 0.2158037573
  const m = shaded.x - shaded.y * 0.1055613458 - shaded.z * 0.0638541728
  const s = shaded.x - shaded.y * 0.0894841775 - shaded.z * 1.291485548
  const l3 = l * l * l
  const m3 = m * m * m
  const s3 = s * s * s
  const bandLinear = std.clamp(
    d.vec3f(
      l3 * 4.0767416621 - m3 * 3.3077115913 + s3 * 0.2309699292,
      l3 * -1.2684380046 + m3 * 2.6097574011 - s3 * 0.3413193965,
      l3 * -0.0041960863 - m3 * 0.7034186147 + s3 * 1.707614701,
    ),
    d.vec3f(0.0),
    d.vec3f(1.0),
  )

  const rgb = oldColor.mul(1.0 - alpha).add(bandLinear.mul(alpha))
  const outputAlpha = cover * (1.0 - alpha) + alpha
  const finalRgb = std.mix(rgb, std.mix(bandLinear, d.vec3f(1.0), d.f32(0.75)), hair)
  const unvisAlpha = std.clamp(outputAlpha * (1.0 - hair) + hair, d.f32(0.0), d.f32(1.0))
  const straight = std.select(d.vec3f(0.0), finalRgb.div(std.max(unvisAlpha, d.f32(1e-4))), unvisAlpha > 0.002)
  const encoded = srgbOetf(std.clamp(straight, d.vec3f(0.0), d.vec3f(1.0)))
  const outAlpha = unvisAlpha * visibility
  if (outAlpha < ALPHA_DISCARD_FLOOR) std.discard()
  return d.vec4f(encoded.mul(outAlpha), outAlpha)
})

export default {
  name: 'distortion-wave',
  sampleViewFormat: 'rgba8unorm-srgb' as const,
  depthTest: false,
  depthWrite: false,
  uniforms: {
    schema: WaveUniformsSchema,
    layout: extraLayout,
    initial: {
      sizeOrigin: [320, 180, 160, 90],
      bgRadius: [0.008, 0.008, 0.01, 0],
      flagsA: [1, 1, 1, 1],
      flagsB: [0, 0, 0, 2],
      motionA: [1, 1, 20, 90],
      motionB: [0.35, 80, 180, 14],
      motionC: [200, 48, 0, 0],
      motionD: [1, 0, 0, 0],
      motionE: [0, 0, 160, 90],
      motionF: [0, 0, 0, 0],
      motionG: [0, 6, 0, 0],
      pal0: [0.7, 0.2, -0.05, 0],
      pal1: [0.6, 0.15, -0.15, 0],
      pal2: [0.6, 0.02, -0.22, 0],
      pal3: [0.8, -0.12, -0.08, 0],
      pal4: [0.88, -0.02, 0.15, 0],
      pal5: [0.72, 0.16, 0.12, 0],
    },
  },
  vertex,
  fragment,
}
