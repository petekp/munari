// Console material — brushed dark metal with raised keys, lit by the open part of
// its own fader slot.
//
// The law: the lit slot is one line of light, and each raised part hides one
// stretch of it from each point of the panel. That stretch has an exact form,
// so a shadow is sharp where it touches its key and soft farther away, with one
// evaluation per key instead of a row of sampled lamps.
//
// Ownership: DimmerConsole.tsx measures the keys. The slot, the cap and all
// light are drawn here; the HTML gives the keys, the legends and their colors.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import {
  createMaterialUniformLayout,
  defineManifestMaterial,
  encodeSurfaceOutput,
  srgbEotf,
  surfaceLayout,
  surfaceTextureUv,
} from '@petepetrash/munari-cli/author'

/** Four scene keys, four color lenses and the fader's cap. The cap is the last. */
const PARTS = 9
const CAP = 8
/** Design px above the metal. */
const LAMP_HEIGHT = 30

const ConsoleUniforms = d.struct({
  // [x, bottom, top, half width] of the slot, in CSS px from the panel's top left
  slot: d.vec4f,
  // linear [r, g, b], strength 0 to 1
  light: d.vec4f,
  // [y the light reaches, CSS px per design px, focus ring 0 to 1, 0]
  fader: d.vec4f,
  // [x, y, w, h] of each raised part
  boxes: d.arrayOf(d.vec4f, PARTS),
  // [corner radius, height, own light 0 to 1, 0] of each raised part
  shapes: d.arrayOf(d.vec4f, PARTS),
})

const uniformsLayout = createMaterialUniformLayout(ConsoleUniforms)

const vertex = tgpu.vertexFn({
  in: { position: d.location(0, d.vec3f), uv: d.location(1, d.vec2f) },
  out: { pos: d.builtin.position, uv: d.vec2f },
})((input) => {
  'use gpu'
  return { pos: surfaceLayout.$.frame.mvp.mul(d.vec4f(input.position, 1.0)), uv: input.uv }
})

const hash = tgpu.fn([d.vec2f], d.f32)((at) => {
  'use gpu'
  let p = std.fract(d.vec3f(at.x, at.y, at.x).mul(0.1031))
  p = p.add(std.dot(p, p.yzx.add(33.33)))
  return std.fract((p.x + p.y) * p.z)
})

/** The panel's HTML at a point in CSS px from its top left, blurred by `lod`. */
const pictureAt = tgpu.fn([d.vec2f, d.f32], d.vec3f)((point, lod) => {
  'use gpu'
  const size = surfaceLayout.$.frame.size
  const uv = d.vec2f(point.x / size.x, 1.0 - point.y / size.y)
  return std.textureSampleLevel(surfaceLayout.$.tex, surfaceLayout.$.samp, surfaceTextureUv(uv), lod).rgb
})

/** Leaves the unlit picture alone and rolls bright light off toward white. */
const tone = tgpu.fn([d.vec3f], d.vec3f)((x) => {
  'use gpu'
  const knee = 0.3
  const rolled = d.vec3f(1.0).sub(std.exp(x.sub(knee).div(knee - 1.0))).mul(1.0 - knee).add(knee)
  return std.select(rolled, x, std.le(x, d.vec3f(knee)))
})

const boxDistance = tgpu.fn([d.vec2f, d.vec4f, d.f32], d.f32)((point, box, radius) => {
  'use gpu'
  const half = box.zw.mul(0.5)
  const q = std.abs(point.sub(box.xy).sub(half)).sub(half).add(radius)
  return std.length(std.max(q, d.vec2f(0.0))) + std.min(std.max(q.x, q.y), 0.0) - radius
})

/** Light from the stretch `low` to `high` of a line that passes at distance `away`. */
const lineLight = tgpu.fn([d.f32, d.f32, d.f32], d.f32)((low, high, away) => {
  'use gpu'
  const square = away * away
  return (high / std.sqrt(square + high * high) - low / std.sqrt(square + low * low)) / away
})

const fragment = tgpu.fragmentFn({
  in: { uv: d.vec2f, position: d.builtin.position },
  out: d.vec4f,
})((input) => {
  'use gpu'
  const u = uniformsLayout.$.u
  const scale = u.fader.y
  const css = d.vec2f(input.uv.x, 1.0 - input.uv.y).mul(surfaceLayout.$.frame.size)
  // Everything below is in design px.
  const point = css.div(scale)
  const slot = u.slot.div(scale)
  const reachY = u.fader.x / scale
  const color = u.light.rgb
  const strength = u.light.w
  const picture = srgbEotf(pictureAt(css, 0.0))

  let height = d.f32(0.0)
  let depth = d.f32(100.0)
  let ownLight = d.f32(0.0)
  let outward = d.vec2f(0.0, 0.0)
  let part = d.i32(-1)
  for (let i = 0; i < PARTS; i++) {
    const box = u.boxes[i].div(scale)
    const away = boxDistance(point, box, u.shapes[i].x / scale)
    if (away < 0.0) {
      height = u.shapes[i].y
      depth = -away
      ownLight = u.shapes[i].z
      part = i
      const local = point.sub(box.xy).sub(box.zw.mul(0.5))
      const corner = box.zw.mul(0.5).sub(u.shapes[i].x / scale)
      outward = std.normalize(std.sign(local).mul(std.max(std.abs(local).sub(corner), d.vec2f(1e-4))))
    }
  }

  // The line of light, seen from this point.
  const low = reachY - point.y
  const high = slot.y - point.y
  const across = slot.x - point.x
  const rise = std.max(LAMP_HEIGHT - height, 6.0)
  const away = std.sqrt(across * across + rise * rise)
  const open = lineLight(low, high, away)
  let hidden = d.f32(0.0)
  const run = std.select(std.min(across, -0.5), std.max(across, 0.5), across >= 0.0)
  for (let i = 0; i < PARTS; i++) {
    const top = u.shapes[i].y
    if (top > height && strength > 0.002) {
      const box = u.boxes[i].div(scale)
      const radius = u.shapes[i].x / scale
      const half = box.zw.mul(0.5)
      const centre = box.xy.add(half).sub(point)
      const first = (centre.x - half.x) / run
      const second = (centre.x + half.x) / run
      const enter = std.max(std.min(first, second), 0.004)
      const to = std.min(std.max(first, second), (top - height) / (LAMP_HEIGHT - height))
      const isBetween = to > enter
      if (isBetween) {
        // Where the light passes nearest the part's middle, the part is this tall.
        const from = std.clamp(centre.x / run, enter, to)
        const corner = std.clamp(std.abs(from * run - centre.x) - half.x + radius, 0.0, radius)
        const tall = half.y - radius + std.sqrt(radius * radius - corner * corner)
        const upper = centre.y - tall
        const lower = centre.y + tall
        const hiddenLow = std.clamp(std.select(upper / to, upper / from, upper < 0.0), low, high)
        const hiddenHigh = std.clamp(std.select(lower / to, lower / from, lower > 0.0), low, high)
        const tip = std.smoothstep(0.0, 7.0, (to - enter) * std.abs(run))
        if (hiddenHigh > hiddenLow) {
          hidden += lineLight(hiddenLow, hiddenHigh, away) * tip
        }
      }
    }
  }
  const seen = std.max(open - hidden, 0.0) / std.max(open, 1e-5)
  const received = strength * 26.0 * open * seen

  // Hairlines run up the panel, so the slot smears sideways across them.
  const hair = hash(d.vec2f(std.floor(input.position.x), 3.0))
  const spread = 9.0 + 0.2 * std.abs(across)
  const rows = 0.5 * (high / std.sqrt(spread * spread + high * high) - low / std.sqrt(spread * spread + low * low))
  const streak = strength * rows * seen / (1.0 + (across * across) / 9000.0)

  const legend = std.smoothstep(0.12, 0.5, std.max(picture.x, std.max(picture.y, picture.z)))
  const metal = picture.mul(1.0 + 0.22 * (hair - 0.5))
    .add(color.mul((received * 0.26) / (1.0 + received * 1.3) + streak * (0.07 + 0.05 * hair)))
  let lit = std.mix(metal, picture.add(color.mul(received * 1.6)), legend)

  if (part >= 0) {
    // Keys: a matte top, a bevel that catches the slot, and a legend lit from below.
    const toLine = std.normalize(d.vec2f(across, std.clamp(0.0, low, high) + 1e-3))
    const bevel = 1.0 - std.smoothstep(0.0, 4.5, depth)
    const facing = std.max(std.dot(outward, toLine), 0.0)
    const lens = ownLight * (1.0 - 0.55 * std.smoothstep(0.0, 14.0, depth) * (1.0 - legend))
    const topLight = received * 0.1 + bevel * facing * received * 0.55 + bevel * 0.006
    const backlight = color.mul(legend * strength * 0.75)
    lit = picture.mul(1.0 + 2.2 * lens).add(color.mul(topLight)).add(backlight.mul(1.0 - ownLight))
    lit = lit.mul(1.0 - 0.6 * (1.0 - std.smoothstep(0.0, 0.9, depth)))
  }

  // The slot: dark metal above the light, the light itself below.
  const inSlot = 1.0 - std.smoothstep(slot.w - 0.5, slot.w + 0.5, std.length(d.vec2f(point.x - slot.x, point.y - std.clamp(point.y, slot.z, slot.y))))
  const isLit = std.smoothstep(-1.0, 1.0, point.y - reachY) * std.smoothstep(0.0, 0.02, strength)
  const middle = 1.0 - std.abs(point.x - slot.x) / slot.w
  const spill = std.exp((point.y - reachY) / 26.0) * strength * 0.5
  const channel = std.mix(color.mul(spill).add(0.0015), color.mul(1.5 + middle).add(middle * 0.9), isLit)
  if (part !== CAP) {
    lit = std.mix(lit, channel, inSlot)
  } else {
    // The cap: turned aluminium with a lit index line.
    const box = u.boxes[CAP].div(scale)
    const local = point.sub(box.xy).sub(box.zw.mul(0.5))
    const ridge = 0.5 + 0.5 * std.cos(local.y * 1.75)
    const side = std.smoothstep(4.0, 5.0, std.abs(local.y))
    const lower = std.smoothstep(box.w * 0.5 - 5.0, box.w * 0.5, local.y)
    const centered = 1.0 / (1.0 + (local.x * local.x) / 500.0)
    const body = d.vec3f(0.07 + 0.055 * ridge * side + 0.05 * (0.5 - local.y / box.w))
    const index = 1.0 - std.smoothstep(1.2, 2.0, std.abs(local.y))
    const lifted = body.add(color.mul(strength * centered * (lower * 1.4 + 0.1 * ridge * side)))
    lit = std.mix(lifted, std.mix(d.vec3f(0.55), color.mul(1.4).add(0.35), std.smoothstep(0.0, 0.1, strength)), index)
    lit = lit.mul(std.smoothstep(0.0, 1.2, depth))
  }
  const capAway = boxDistance(point, u.boxes[CAP].div(scale), 6.0)
  const ring = std.smoothstep(4.0, 4.6, capAway) * (1.0 - std.smoothstep(6.4, 7.0, capAway))
  lit = std.mix(lit, d.vec3f(0.8), ring * u.fader.z)

  const toned = tone(lit)
  const grain = (hash(std.floor(input.position.xy)) - 0.5) / 255.0
  return encodeSurfaceOutput(std.max(toned.add(std.sqrt(std.max(toned, d.vec3f(0.0))).mul(grain * 2.0)), d.vec3f(0.0)), 1.0, input.uv)
})

export default defineManifestMaterial({
  name: 'dimmer-console',
  sampleViewFormat: 'rgba8unorm',
  doubleSided: false,
  depthTest: true,
  depthWrite: false,
  uniforms: {
    schema: ConsoleUniforms,
    layout: uniformsLayout,
    initial: {
      slot: [0, 0, 0, 5],
      light: [1, 0.5, 0.1, 0],
      fader: [0, 1, 0, 0],
      boxes: Array.from({ length: PARTS }, () => d.vec4f(0, 0, 0, 0)),
      shapes: Array.from({ length: PARTS }, () => d.vec4f(0, 0, 0, 0)),
    },
  },
  vertex,
  fragment,
})
