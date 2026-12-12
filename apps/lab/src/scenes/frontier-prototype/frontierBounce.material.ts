// Lateral light-bounce glass material — integrates chroma-weighted 2D radiance
// from a sibling emitter capture at `@group(1)` into 12-tap Vogel scatter,
// 4-tap quadrant ambient fill, and a 1.25 px directional bevel catchlight.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import {
  ALPHA_DISCARD_FLOOR,
  sampleSurfaceLinear,
  srgbOetf,
  surfaceLayout,
} from '@petepetrash/munari-cli/author'

export const BounceUniformsSchema = d.struct({
  panelRectCss: d.vec4f,
  emitterRectCss: d.vec4f,
  // [cornerRadius, emitterReady, baseR, baseG]
  glassMetaA: d.vec4f,
  // [baseB, verticalLift, emitBoost, toneShoulder]
  glassMetaB: d.vec4f,
  // [scatterGain, ambientGain, rimGain, brushStrength]
  gainParams: d.vec4f,
  // [blackFloor, chromaFloor, chromaLow, chromaHigh]
  chromaParams: d.vec4f,
  // [chromaBoost, blurNormalPx, blurParallelPx, parallelRatio]
  chromaBlur: d.vec4f,
  // [roughnessScale, baseMip, mipPerPx, mipMin]
  mipParams: d.vec4f,
  // [mipMax, falloffPx, spanSigmaPx, penetrateBasePx]
  reachParams: d.vec4f,
  // [penetratePerPx, distanceKneePx, brushFrequency, ambientMip]
  reachParamsB: d.vec4f,
  // [ambientReachPx, rimFacingPower, rimReachPx, 0]
  rimParams: d.vec4f,
})

const extraLayout = tgpu
  .bindGroupLayout({
    u: { uniform: BounceUniformsSchema },
    extraSamp: { sampler: 'filtering' },
    extraTex: { texture: d.texture2d(d.f32) },
  })
  .$idx(1)

const chromaVibrant = tgpu.fn([d.vec3f], d.vec3f)((texelRgb) => {
  'use gpu'
  const u = extraLayout.$.u
  const blackFloor = u.chromaParams.x
  const chromaFloor = u.chromaParams.y
  const chromaLow = u.chromaParams.z
  const chromaHigh = u.chromaParams.w
  const chromaBoost = u.chromaBlur.x

  const raw = std.max(texelRgb.sub(d.vec3f(blackFloor)), d.vec3f(0.0))
  const maxC = std.max(raw.x, std.max(raw.y, raw.z))
  const minC = std.min(raw.x, std.min(raw.y, raw.z))
  const chroma = maxC - minC
  const cWeight = std.mix(chromaFloor, d.f32(1.0), std.smoothstep(chromaLow, chromaHigh, chroma))
  const luma = std.dot(raw, d.vec3f(0.2126, 0.7152, 0.0722))
  return std.max(std.mix(d.vec3f(luma), raw, chromaBoost), d.vec3f(0.0)).mul(cWeight)
})

const sampleCssVibrant = tgpu.fn([d.vec2f, d.vec2f, d.vec2f, d.f32], d.vec3f)((sampleCss, emitMin, emitSize, mipLod) => {
  'use gpu'
  const eu = std.clamp((sampleCss.x - emitMin.x) / emitSize.x, d.f32(0.015), d.f32(0.985))
  const ev = std.clamp(1.0 - (sampleCss.y - emitMin.y) / emitSize.y, d.f32(0.015), d.f32(0.985))
  const texel = std.textureSampleLevel(extraLayout.$.extraTex, extraLayout.$.extraSamp, d.vec2f(eu, 1.0 - ev), mipLod)
  return chromaVibrant(texel.rgb)
})

const vogelTap = tgpu.fn(
  [d.f32, d.f32, d.vec2f, d.vec2f, d.vec2f, d.f32, d.f32, d.vec2f, d.vec2f, d.f32, d.f32],
  d.vec3f,
)((vx, vy, dirToEmit, perpDir, scatterCenter, radN, radP, emitMin, emitSize, mipLod) => {
  'use gpu'
  const offsetCss = dirToEmit.mul(radN * vx).add(perpDir.mul(radP * vy))
  return sampleCssVibrant(scatterCenter.add(offsetCss), emitMin, emitSize, mipLod)
})

const quadrantTap = tgpu.fn(
  [d.f32, d.f32, d.vec2f, d.vec2f, d.vec2f, d.f32, d.f32, d.f32],
  d.vec3f,
)((sx, sy, worldCss, emitMin, emitSize, ambientReach, falloff, ambientMip) => {
  'use gpu'
  const patchCss = emitMin.add(d.vec2f(emitSize.x * sx, emitSize.y * sy))
  const dist = std.length(worldCss.sub(patchCss))
  const dr = dist / ambientReach
  const w = std.exp(-dist / (falloff * 1.25)) / (1.0 + dr * dr)
  const qTex = std.textureSampleLevel(
    extraLayout.$.extraTex,
    extraLayout.$.extraSamp,
    d.vec2f(sx, sy),
    ambientMip,
  )
  return chromaVibrant(qTex.rgb).mul(w)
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
  const st = input.uv
  const size = std.max(u.panelRectCss.zw, d.vec2f(1.0))
  const halfSize = size.mul(0.5)
  const localCss = d.vec2f(st.x * size.x, (1.0 - st.y) * size.y)
  const pCss = localCss.sub(halfSize)
  const worldCss = u.panelRectCss.xy.add(localCss)

  const cornerRadius = u.glassMetaA.x
  const r = std.min(cornerRadius, std.min(halfSize.x, halfSize.y) - 1.0)
  const b = halfSize.sub(d.vec2f(r))
  const q = std.abs(pCss).sub(b)
  const outside = std.max(q, d.vec2f(0.0))
  const outLen = std.length(outside)
  const sdf = outLen + std.min(std.max(q.x, q.y), d.f32(0.0)) - r
  const mask = 1.0 - std.smoothstep(d.f32(-0.85), d.f32(0.85), sdf)

  const safeOutGrad = outside.div(std.max(outLen, d.f32(1e-4)))
  const inGrad = d.vec2f(
    std.select(d.f32(0.0), d.f32(1.0), q.x > q.y),
    std.select(d.f32(1.0), d.f32(0.0), q.x > q.y),
  )
  const signP = d.vec2f(
    std.select(d.f32(-1.0), d.f32(1.0), pCss.x >= 0.0),
    std.select(d.f32(-1.0), d.f32(1.0), pCss.y >= 0.0),
  )
  const grad2 = std.select(inGrad, safeOutGrad, outLen > 0.001).mul(signP)

  const emitMin = u.emitterRectCss.xy
  const emitSize = std.max(u.emitterRectCss.zw, d.vec2f(8.0))
  const emitMax = emitMin.add(emitSize)

  const closestCss = std.clamp(worldCss, emitMin, emitMax)
  const seamVec = closestCss.sub(worldCss)
  const distToEmit = std.length(seamVec)
  const dirToEmit = seamVec.div(std.max(distToEmit, d.f32(1e-3)))
  const perpDir = d.vec2f(-dirToEmit.y, dirToEmit.x)

  const panelMin = u.panelRectCss.xy
  const panelMax = panelMin.add(size)
  const seamGapX = std.max(emitMin.x - panelMax.x, panelMin.x - emitMax.x)
  const seamGapY = std.max(emitMin.y - panelMax.y, panelMin.y - emitMax.y)
  const dxOut = std.max(emitMin.x - worldCss.x, std.max(worldCss.x - emitMax.x, d.f32(0.0)))
  const dyOut = std.max(emitMin.y - worldCss.y, std.max(worldCss.y - emitMax.y, d.f32(0.0)))
  const offAxis = std.select(dxOut, dyOut, seamGapX >= seamGapY)
  const spanRatio = offAxis / std.max(u.reachParams.z, d.f32(16.0))
  const spanFade = std.exp(-(spanRatio * spanRatio))

  const mipLod = std.clamp(
    u.mipParams.y + distToEmit * u.mipParams.z,
    u.mipParams.w,
    u.reachParams.x,
  )

  const minHalf = std.min(emitSize.x, emitSize.y) * 0.46
  const penetratePx = std.clamp(
    u.reachParams.w + distToEmit * u.reachParamsB.x,
    d.f32(24.0),
    minHalf,
  )
  const inset = std.min(d.vec2f(24.0), emitSize.mul(0.25))
  const scatterCenter = std.clamp(
    closestCss.add(dirToEmit.mul(penetratePx)),
    emitMin.add(inset),
    emitMax.sub(inset),
  )

  const radNormal = u.chromaBlur.y + distToEmit * u.mipParams.x
  const radParallel = u.chromaBlur.z + distToEmit * (u.mipParams.x * u.chromaBlur.w)

  let vogelAcc = vogelTap(d.f32(0.204124), d.f32(0.0), dirToEmit, perpDir, scatterCenter, radNormal, radParallel, emitMin, emitSize, mipLod, d.f32(0.0))
  vogelAcc = vogelAcc.add(vogelTap(d.f32(-0.260742), d.f32(0.239205), dirToEmit, perpDir, scatterCenter, radNormal, radParallel, emitMin, emitSize, mipLod, d.f32(0.0)))
  vogelAcc = vogelAcc.add(vogelTap(d.f32(0.040292), d.f32(-0.454632), dirToEmit, perpDir, scatterCenter, radNormal, radParallel, emitMin, emitSize, mipLod, d.f32(0.0)))
  vogelAcc = vogelAcc.add(vogelTap(d.f32(0.371625), d.f32(0.391952), dirToEmit, perpDir, scatterCenter, radNormal, radParallel, emitMin, emitSize, mipLod, d.f32(0.0)))
  vogelAcc = vogelAcc.add(vogelTap(d.f32(-0.608733), d.f32(-0.066672), dirToEmit, perpDir, scatterCenter, radNormal, radParallel, emitMin, emitSize, mipLod, d.f32(0.0)))
  vogelAcc = vogelAcc.add(vogelTap(d.f32(0.517737), d.f32(-0.436201), dirToEmit, perpDir, scatterCenter, radNormal, radParallel, emitMin, emitSize, mipLod, d.f32(0.0)))
  vogelAcc = vogelAcc.add(vogelTap(d.f32(-0.141982), d.f32(0.722854), dirToEmit, perpDir, scatterCenter, radNormal, radParallel, emitMin, emitSize, mipLod, d.f32(0.0)))
  vogelAcc = vogelAcc.add(vogelTap(d.f32(-0.391620), d.f32(-0.686744), dirToEmit, perpDir, scatterCenter, radNormal, radParallel, emitMin, emitSize, mipLod, d.f32(0.0)))
  vogelAcc = vogelAcc.add(vogelTap(d.f32(0.793259), d.f32(0.281174), dirToEmit, perpDir, scatterCenter, radNormal, radParallel, emitMin, emitSize, mipLod, d.f32(0.0)))
  vogelAcc = vogelAcc.add(vogelTap(d.f32(-0.779850), d.f32(0.428971), dirToEmit, perpDir, scatterCenter, radNormal, radParallel, emitMin, emitSize, mipLod, d.f32(0.0)))
  vogelAcc = vogelAcc.add(vogelTap(d.f32(0.415022), d.f32(-0.822976), dirToEmit, perpDir, scatterCenter, radNormal, radParallel, emitMin, emitSize, mipLod, d.f32(0.0)))
  vogelAcc = vogelAcc.add(vogelTap(d.f32(0.160495), d.f32(0.965214), dirToEmit, perpDir, scatterCenter, radNormal, radParallel, emitMin, emitSize, mipLod, d.f32(0.0)))
  const vogelAvg = vogelAcc.mul(1.0 / 12.0)

  const falloff = std.max(u.reachParams.y, d.f32(40.0))
  const distDecay = std.exp(-distToEmit / falloff) / (1.0 + distToEmit / u.reachParamsB.y)
  const brushCoord = std.dot(worldCss, perpDir)
  const brushMod = 1.0 + std.sin(brushCoord * u.reachParamsB.z) * u.gainParams.w
  const scatterRgb = vogelAvg.mul(distDecay * spanFade * brushMod * u.gainParams.x * 0.56)

  const ambientReach = u.rimParams.x
  const ambientMip = u.reachParamsB.w
  const ambientAcc = quadrantTap(d.f32(0.25), d.f32(0.25), worldCss, emitMin, emitSize, ambientReach, falloff, ambientMip)
    .add(quadrantTap(d.f32(0.75), d.f32(0.25), worldCss, emitMin, emitSize, ambientReach, falloff, ambientMip))
    .add(quadrantTap(d.f32(0.25), d.f32(0.75), worldCss, emitMin, emitSize, ambientReach, falloff, ambientMip))
    .add(quadrantTap(d.f32(0.75), d.f32(0.75), worldCss, emitMin, emitSize, ambientReach, falloff, ambientMip))
  const ambientRgb = ambientAcc.mul(spanFade * u.gainParams.y * 0.24)

  const bevelBand = std.smoothstep(d.f32(-1.6), d.f32(-0.15), sdf)
  const subtleEdge = std.smoothstep(d.f32(-4.5), d.f32(0.0), sdf) * 0.06
  const ambientRim = (0.022 - grad2.y * 0.012) * bevelBand
  const facing = std.pow(std.max(std.dot(grad2, dirToEmit), d.f32(1e-4)), u.rimParams.y)
  const rimProx = std.exp(-distToEmit / u.rimParams.z) * spanFade
  const rimRgb = vogelAvg
    .add(d.vec3f(0.06))
    .mul((bevelBand * 0.95 + subtleEdge) * facing * rimProx * u.gainParams.z)

  const emitterReady = u.glassMetaA.y
  const emitBoost = u.glassMetaB.z
  const toneShoulder = u.glassMetaB.w
  const rawBounce = scatterRgb.add(ambientRgb).add(rimRgb).mul(emitBoost * emitterReady)
  const compressedBounce = rawBounce.div(d.vec3f(1.0).add(rawBounce.mul(toneShoulder)))

  const baseColor = d.vec3f(u.glassMetaA.z, u.glassMetaA.w, u.glassMetaB.x)
  const verticalLift = 1.04 - (1.0 - st.y) * u.glassMetaB.y
  const glassRgb = baseColor
    .mul(verticalLift)
    .add(d.vec3f(0.86, 0.9, 0.98).mul(ambientRim))
    .add(compressedBounce)

  const fg = sampleSurfaceLinear(st)
  const compositeLinear = std.mix(glassRgb, fg.rgb, fg.a)
  const encoded = srgbOetf(std.clamp(compositeLinear, d.vec3f(0.0), d.vec3f(1.0)))
  if (mask < ALPHA_DISCARD_FLOOR) std.discard()
  return d.vec4f(encoded.mul(mask), mask)
})

export default {
  name: 'frontier-bounce',
  sampleViewFormat: 'rgba8unorm' as const,
  depthTest: false,
  depthWrite: false,
  uniforms: {
    schema: BounceUniformsSchema,
    layout: extraLayout,
    initial: {
      panelRectCss: [8, 8, 216, 560],
      emitterRectCss: [290, 110, 512, 356],
      glassMetaA: [18, 0, 0.0097, 0.0116],
      glassMetaB: [0.0159, 0.07, 1, 1.45],
      gainParams: [1.04, 0.28, 0.94, 0],
      chromaParams: [0.013, 0.11, 0.03, 0.24],
      chromaBlur: [1.38, 44, 44, 1.0],
      mipParams: [0.3, 2.1, 0.011, 1.0],
      reachParams: [4.2, 146, 44, 30],
      reachParamsB: [0.38, 180, 1.25, 2.8],
      rimParams: [148.32, 1.75, 120, 0],
    },
  },
  vertex,
  fragment,
}
