// Selection glass bead material — C-infinity log-sum-exp per-line SDF strips,
// 12-tap Jittered Snell dispersion + frost, Beer-Lambert tint, Blinn specular/
// sheen/Fresnel layers, and single-pass directional shadow + caustic gleam.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import {
  ALPHA_DISCARD_FLOOR,
  createMaterialUniformLayout,
  defineManifestMaterial,
  srgbEotf,
  srgbOetf,
  surfaceLayout,
  surfaceTextureUv,
} from '@petepetrash/munari-cli/author'

const SelectionUniformsSchema = d.struct({
  rect0: d.vec4f,
  rect1: d.vec4f,
  rect2: d.vec4f,
  rect3: d.vec4f,
  rect4: d.vec4f,
  rect5: d.vec4f,
  rect6: d.vec4f,
  rect7: d.vec4f,
  // [w, h, shadowOffX, shadowOffY]
  sizeShadow: d.vec4f,
  // [lx, ly, lz, follow]
  lightDirFollow: d.vec4f,
  // [px, py, pz, rectCount]
  lightPosCount: d.vec4f,
  // [t, corner, edge, height]
  shape: d.vec4f,
  // [weld, caustic, magnify, refract]
  opticsA: d.vec4f,
  // [ior, disperse, frost, shadowSoft]
  opticsB: d.vec4f,
  // [shadowAlpha, tintGain, reflect, depth]
  shadeA: d.vec4f,
  // [spec, specPow, specOp, sheen]
  shadeB: d.vec4f,
  // [sheenPow, sheenOp, rim, rimPow]
  shadeC: d.vec4f,
  // [tintR, tintG, tintB, 0]
  tint: d.vec4f,
})

const uniformsLayout = createMaterialUniformLayout(SelectionUniformsSchema)

const SoftBoxOut = d.struct({
  d: d.f32,
  grad: d.vec2f,
})

const BubbleAcc = d.struct({
  m: d.f32,
  s: d.f32,
  g: d.vec2f,
  center: d.vec2f,
  halfH: d.f32,
})

const BubbleNear = d.struct({
  d: d.f32,
  grad: d.vec2f,
  center: d.vec2f,
  halfH: d.f32,
})

const sdSoftBox = tgpu.fn([d.vec2f, d.vec2f, d.f32], SoftBoxOut)((p, b, r) => {
  'use gpu'
  const k = std.max(r * 0.42, 1e-3)
  const q = d.vec4f(p.x, p.y, -p.x, -p.y).sub(d.vec4f(b.x, b.y, b.x, b.y))
  const m = std.max(std.max(q.x, q.y), std.max(q.z, q.w))
  const w = std.exp(q.sub(d.vec4f(m)).div(k))
  const sum = w.x + w.y + w.z + w.w
  return SoftBoxOut({
    d: m + k * std.log(sum),
    grad: d.vec2f(w.x - w.z, w.y - w.w).div(sum),
  })
})

const mergeBox = tgpu.fn([BubbleAcc, d.vec4f, d.f32, d.f32, d.vec2f, d.f32, d.f32], BubbleAcc)(
  (acc, rect, index, count, p, corner, k) => {
    'use gpu'
    if (index >= count) {
      return BubbleAcc({ m: acc.m, s: acc.s, g: acc.g, center: acc.center, halfH: acc.halfH })
    }
    const bi = d.vec2f(rect.z * 0.5, rect.w * 0.5)
    const rr = std.min(corner, std.min(bi.x, bi.y))
    const ci = d.vec2f(rect.x + bi.x, rect.y + bi.y)
    const box = sdSoftBox(p.sub(ci), bi, rr)
    const di = box.d
    const gi = box.grad
    if (di < acc.m) {
      const re = std.exp((di - acc.m) / k)
      return BubbleAcc({
        m: di,
        s: acc.s * re + 1.0,
        g: acc.g.mul(re).add(gi),
        center: ci,
        halfH: bi.y - std.max(rr * 0.42, 1e-3) * 0.6931,
      })
    }
    const w = std.exp((acc.m - di) / k)
    return BubbleAcc({
      m: acc.m,
      s: acc.s + w,
      g: acc.g.add(gi.mul(w)),
      center: acc.center,
      halfH: acc.halfH,
    })
  },
)

const bubbleNear = tgpu.fn([d.vec2f], BubbleNear)((p) => {
  'use gpu'
  const u = uniformsLayout.$.u
  const k = std.max(u.opticsA.x * 0.36, 1e-3)
  const corner = u.shape.y
  const count = u.lightPosCount.w
  let acc = BubbleAcc({
    m: 1e5,
    s: 0.0,
    g: d.vec2f(0.0, 0.0),
    center: d.vec2f(0.0, 0.0),
    halfH: 1.0,
  })
  acc = mergeBox(acc, u.rect0, 0.0, count, p, corner, k)
  acc = mergeBox(acc, u.rect1, 1.0, count, p, corner, k)
  acc = mergeBox(acc, u.rect2, 2.0, count, p, corner, k)
  acc = mergeBox(acc, u.rect3, 3.0, count, p, corner, k)
  acc = mergeBox(acc, u.rect4, 4.0, count, p, corner, k)
  acc = mergeBox(acc, u.rect5, 5.0, count, p, corner, k)
  acc = mergeBox(acc, u.rect6, 6.0, count, p, corner, k)
  acc = mergeBox(acc, u.rect7, 7.0, count, p, corner, k)
  const safeS = std.max(acc.s, 1.0)
  return BubbleNear({
    d: acc.m - k * std.log(safeS),
    grad: acc.g.div(safeS),
    center: acc.center,
    halfH: acc.halfH,
  })
})

const lightDirAt = tgpu.fn([d.vec2f], d.vec3f)((p) => {
  'use gpu'
  const u = uniformsLayout.$.u
  const lFix = std.normalize(d.vec3f(u.lightDirFollow.x, -u.lightDirFollow.y, u.lightDirFollow.z))
  const lPt = std.normalize(d.vec3f(u.lightPosCount.x - p.x, u.lightPosCount.y - p.y, u.lightPosCount.z))
  return std.normalize(std.mix(lFix, lPt, u.lightDirFollow.w))
})

const sampleLinearAtPx = tgpu.fn([d.vec2f, d.vec2f], d.vec4f)((px, size) => {
  'use gpu'
  const uv = d.vec2f(
    std.clamp(px.x / std.max(size.x, 1.0), 0.0, 1.0),
    1.0 - std.clamp(px.y / std.max(size.y, 1.0), 0.0, 1.0),
  )
  const pm = std.textureSampleLevel(surfaceLayout.$.tex, surfaceLayout.$.samp, surfaceTextureUv(uv), 0.0)
  const straight = std.select(d.vec3f(0.0), pm.rgb.div(std.max(pm.a, 1e-4)), pm.a > 0.002)
  return d.vec4f(srgbEotf(straight), pm.a)
})

const vertex = tgpu.vertexFn({
  in: {
    position: d.location(0, d.vec3f),
    uv: d.location(1, d.vec2f),
  },
  out: {
    pos: d.builtin.position,
    uv: d.vec2f,
  },
})((input) => {
  'use gpu'
  return {
    pos: surfaceLayout.$.frame.mvp.mul(d.vec4f(input.position, 1.0)),
    uv: input.uv,
  }
})

const fragment = tgpu.fragmentFn({
  in: {
    fragPos: d.builtin.position,
    uv: d.vec2f,
  },
  out: d.vec4f,
})((input) => {
  'use gpu'
  const u = uniformsLayout.$.u
  const size = u.sizeShadow.xy
  const p = d.vec2f(input.uv.x * size.x, (1.0 - input.uv.y) * size.y)
  const near = bubbleNear(p)
  const dist = near.d
  // Compute derivative in uniform control flow before branching on `dist`.
  const aa = std.fwidth(dist) + 1e-4
  const tOn = u.shape.x

  if (dist > 0.0) {
    const lVec = lightDirAt(p)
    const lPlane = std.normalize(d.vec2f(lVec.x, lVec.y).add(d.vec2f(1e-5, 1e-5)))
    const down = std.clamp(0.5 - std.dot(near.grad, lPlane) * 0.5, d.f32(0.0), d.f32(1.0))
    const shadowSoft = u.opticsB.w
    const sd = bubbleNear(p.sub(u.sizeShadow.zw)).d
    const shade = 1.0 - std.smoothstep(-shadowSoft, shadowSoft, sd)
    const inner = std.smoothstep(d.f32(0.0), shadowSoft * 2.5, -sd)
    const contact = std.exp(-dist / std.max(shadowSoft * 0.35, 0.5)) * (0.12 + down * down * 0.88)
    const occ = 1.0 - (1.0 - contact * 0.7) * (1.0 - shade * 0.9)
    const caustic = u.opticsA.y
    const shadow = occ * (1.0 - caustic * inner * 0.6)
    const q = (sd + shadowSoft * 1.2) / std.max(shadowSoft, 1.0)
    const band = std.exp(-q * q) * down * down
    const carve = std.clamp(1.0 - caustic * band * 1.5, d.f32(0.0), d.f32(1.0))
    const extAlpha = u.shadeA.x * tOn * shadow * carve
    const residue = caustic * band * 0.25
    const gleam = residue * residue * tOn
    if (extAlpha < ALPHA_DISCARD_FLOOR && gleam < 0.001) std.discard()
    const gleamRgb = srgbOetf(std.clamp(d.vec3f(1.0, 0.97, 0.88).mul(gleam), d.vec3f(0.0), d.vec3f(1.0)))
    return d.vec4f(gleamRgb, extAlpha)
  }

  const height = u.shape.w
  const eEff = std.max(u.shape.z, 1e-3)
  const uu = std.exp(std.min(dist, 0.0) / eEff)
  const h = height * std.sqrt(std.max(1.0 - uu, 1e-4))
  const fill = h / std.max(height, 1e-4)
  const root = std.max(std.sqrt(std.max(1.0 - uu, 0.0)), 0.01)
  const dhdd = (-height * uu) / (eEff * 2.0 * root)
  const norm = std.normalize(d.vec3f(-near.grad.x * dhdd, -near.grad.y * dhdd, 1.0))

  const lensed = std.mix(p, near.center, u.opticsA.z * fill * tOn)
  const bendVec = std.refract(d.vec3f(0.0, 0.0, -1.0), norm, 1.0 / std.max(u.opticsB.x, 1.0))
  const bend = d.vec2f(bendVec.x, bendVec.y).mul(u.opticsA.w * tOn)

  const ignDot = std.dot(input.fragPos.xy, d.vec2f(0.06711056, 0.00583715))
  const ign = std.fract(std.fract(ignDot) * 52.9829189)
  let accRgb = d.vec3f(0.0, 0.0, 0.0)
  let wSum = d.vec3f(1e-4, 1e-4, 1e-4)
  let accAlpha = d.f32(0.0)
  const disperse = u.opticsB.y
  const frost = u.opticsB.z
  for (let i = 0; i < 12; i++) {
    const fi = (d.f32(i) + ign) / 12.0
    const sw = d.vec3f(
      1.0 - std.smoothstep(d.f32(0.0), d.f32(0.75), fi),
      1.0 - std.abs(fi - 0.5) * 2.0,
      std.smoothstep(d.f32(0.25), d.f32(1.0), fi),
    )
    const ang = (d.f32(i) + 0.5) * 2.39996 + ign * 6.2832
    const scatter = d.vec2f(std.cos(ang), std.sin(ang)).mul(std.sqrt(fi) * frost * tOn)
    const dispScale = std.mix(1.0 - disperse, 1.0 + disperse, fi)
    const tapPx = lensed.add(bend.mul(dispScale)).add(scatter)
    const s = sampleLinearAtPx(tapPx, size)
    accRgb = accRgb.add(s.rgb.mul(s.a).mul(sw))
    wSum = wSum.add(sw)
    accAlpha += s.a
  }

  let rgb = accRgb.div(wSum)
  let alpha = accAlpha / 12.0

  const halfH = std.max(near.halfH, 1.0)
  const up = std.clamp((near.center.y - p.y) / halfH, -1.0, 1.0)
  rgb = rgb.mul(std.mix(1.0, 1.0 + u.shadeA.w * up, tOn * fill))

  const absRgb = std.exp(u.tint.xyz.sub(d.vec3f(1.0)).mul(u.shadeA.y * 2.0 * fill * tOn))
  rgb = rgb.mul(absRgb)

  const lVec = lightDirAt(p)
  const lPlane = std.normalize(d.vec2f(lVec.x, lVec.y).add(d.vec2f(1e-5, 1e-5)))
  const lambert = std.max(std.dot(norm, lVec), 1e-4)
  const flatL = std.max(lVec.z, 1e-4)
  const hv = std.normalize(lVec.add(d.vec3f(0.0, 0.0, 1.0)))
  const specPow = u.shadeB.y
  const sheenPow = u.shadeC.x
  const specN = (specPow + 2.0) / 6.2832
  const sheenN = (sheenPow + 2.0) / 6.2832
  const specLobe = std.pow(std.max(std.dot(norm, hv), 1e-4), specPow) * specN
  const sheenLobe = std.max(std.pow(lambert, sheenPow) - std.pow(flatL, sheenPow), 0.0) * sheenN
  const rimGlow = std.pow(std.clamp(1.0 - norm.z, 1e-4, 1.0), u.shadeC.w)

  const downIn = std.clamp(0.5 - std.dot(near.grad, lPlane) * 0.5, d.f32(0.0), d.f32(1.0))
  const thin = 1.0 - fill
  const foot = thin * thin * (0.12 + downIn * downIn * 0.88)
  rgb = rgb.mul(1.0 - u.shadeA.x * 0.7 * foot * tOn)

  const f0 = 0.05
  const fres = f0 + std.pow(std.clamp(1.0 - norm.z, 1e-4, 1.0), 5.0) * (1.0 - f0)
  const fresR = (fres - f0) / (1.0 - f0)
  const reflVec = std.reflect(d.vec3f(0.0, 0.0, -1.0), norm)
  const qb = (-reflVec.y - 0.5) / 0.3
  const wBand = std.exp(-qb * qb)
  const room = std.mix(std.mix(0.35, 3.0, wBand), 0.08, std.smoothstep(d.f32(0.05), d.f32(0.7), reflVec.y))
  const wR = fresR * u.shadeA.z * tOn
  rgb = rgb.mul(1.0 - wR).add(d.vec3f(room).mul(wR))
  alpha = alpha * (1.0 - wR) + wR

  const ql = (fill - 0.35) / 0.25
  const lip = std.exp(-ql * ql) * downIn * downIn
  rgb = rgb.add(d.vec3f((rimGlow * u.shadeC.z + u.opticsA.y * lip * 0.12) * tOn * alpha))

  const wH =
    std.min(
      std.clamp(specLobe * u.shadeB.x, d.f32(0.0), d.f32(1.0)) * u.shadeB.z +
        std.clamp(sheenLobe * u.shadeB.w, d.f32(0.0), d.f32(1.0)) * u.shadeC.y,
      1.0,
    ) * tOn
  rgb = rgb.mul(1.0 - wH).add(d.vec3f(wH))
  alpha = alpha * (1.0 - wH) + wH

  const fade = (1.0 - std.smoothstep(-aa, aa, dist)) * std.min(tOn * 3.0, 1.0)
  const encoded = srgbOetf(std.clamp(rgb, d.vec3f(0.0), d.vec3f(1.0)))
  const outAlpha = alpha * fade
  if (outAlpha < ALPHA_DISCARD_FLOOR) std.discard()
  return d.vec4f(encoded.mul(fade), outAlpha)
})

export default defineManifestMaterial({
  name: 'selection-bead',
  sampleViewFormat: 'rgba8unorm',
  doubleSided: false,
  depthTest: false,
  depthWrite: false,
  uniforms: {
    schema: SelectionUniformsSchema,
    layout: uniformsLayout,
    initial: {
      rect0: [0, 0, 0, 0],
      rect1: [0, 0, 0, 0],
      rect2: [0, 0, 0, 0],
      rect3: [0, 0, 0, 0],
      rect4: [0, 0, 0, 0],
      rect5: [0, 0, 0, 0],
      rect6: [0, 0, 0, 0],
      rect7: [0, 0, 0, 0],
      sizeShadow: [1, 1, 0, 5],
      lightDirFollow: [0, 0, 1, 0.32],
      lightPosCount: [0, 0, 570, 0],
      shape: [0, 24, 30, 17.5],
      opticsA: [0, 0.74, 0.03, 20],
      opticsB: [1.1, 0.07, 0, 8],
      shadeA: [0.1, 0.59, 0.66, 0],
      shadeB: [0.05, 256, 1, 0.6],
      shadeC: [24, 0.34, 0.48, 1.9],
      tint: [0.2016, 0.5271, 1.0, 0],
    },
  },
  vertex,
  fragment,
})
