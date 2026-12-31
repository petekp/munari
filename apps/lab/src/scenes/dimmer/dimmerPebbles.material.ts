// Pebbles material — glass pebbles on dark stone, lit by a bead that rolls along
// a groove past them.
//
// The law: a pebble is a lens. Light that would reach the stone through one is
// gathered into a bright pool on its far side, in the pebble's own color, and
// the ground around the pool stays dark. The bead lies lower than a lamp would,
// so the pools are long and turn as it rolls.
//
// Ownership: DimmerPebbles.tsx measures the pebbles and places the bead. The
// groove, the bead and all light are drawn here; the HTML gives the labels.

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

/** Four scene pebbles and four color pebbles. */
const PEBBLES = 8
/** Design px above the stone: the bead's centre, and the middle of a pebble. */
const BEAD_HEIGHT = 40

const PebbleUniforms = d.struct({
  // [x, y, radius, focus ring 0 to 1] in CSS px from the panel's top left
  bead: d.vec4f,
  // linear [r, g, b], strength 0 to 1
  light: d.vec4f,
  // the groove's ends: [left x, left y, right x, right y]
  groove: d.vec4f,
  // [CSS px per design px, 0, 0, 0]
  scale: d.vec4f,
  // [centre x, centre y, half width, half height]
  pebbles: d.arrayOf(d.vec4f, PEBBLES),
  // linear [r, g, b] the glass lets through, height in design px
  tints: d.arrayOf(d.vec4f, PEBBLES),
})

const uniformsLayout = createMaterialUniformLayout(PebbleUniforms)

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

/** Smooth noise around 0, with its slope. */
const bumps = tgpu.fn([d.vec2f], d.vec2f)((at) => {
  'use gpu'
  const cell = std.floor(at)
  const f = at.sub(cell)
  const s = f.mul(f).mul(d.vec2f(3.0).sub(f.mul(2.0)))
  const ds = f.mul(d.vec2f(1.0).sub(f)).mul(6.0)
  const a = hash(cell)
  const b = hash(cell.add(d.vec2f(1.0, 0.0)))
  const c = hash(cell.add(d.vec2f(0.0, 1.0)))
  const e = hash(cell.add(d.vec2f(1.0, 1.0)))
  const twist = a - b - c + e
  return d.vec2f(ds.x * (b - a + twist * s.y), ds.y * (c - a + twist * s.x))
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

const fragment = tgpu.fragmentFn({
  in: { uv: d.vec2f, position: d.builtin.position },
  out: d.vec4f,
})((input) => {
  'use gpu'
  const u = uniformsLayout.$.u
  const scale = u.scale.x
  const css = d.vec2f(input.uv.x, 1.0 - input.uv.y).mul(surfaceLayout.$.frame.size)
  // Everything below is in design px.
  const point = css.div(scale)
  const bead = u.bead.xyz.div(scale)
  const groove = u.groove.div(scale)
  const color = u.light.rgb
  const strength = u.light.w
  const toBead = bead.xy.sub(point)
  const span = std.length(toBead)

  // Which pebble this point is in, and what the light passes on its way here.
  let passed = d.vec3f(1.0)
  let cover = d.f32(0.0)
  let glass = d.vec3f(1.0)
  let local = d.vec2f(0.0, 0.0)
  let centre = d.vec2f(0.0, 0.0)
  for (let i = 0; i < PEBBLES; i++) {
    const pebble = u.pebbles[i].div(scale)
    const tint = u.tints[i]
    const here = point.sub(pebble.xy).div(pebble.zw)
    const inside = 1.0 - std.length(here)
    const small = std.min(pebble.z, pebble.w)
    if (inside > -0.03) {
      cover = std.clamp(inside * small * scale + 0.5, 0.0, 1.0)
      glass = d.vec3f(tint.xyz)
      local = d.vec2f(here)
      centre = d.vec2f(pebble.xy)
    }
    const through = point.add(toBead.mul((tint.w * 0.42) / BEAD_HEIGHT)).sub(pebble.xy).div(pebble.zw)
    const out = std.length(through)
    const soft = 0.05 + std.min(0.0009 * span, 0.25)
    if (out < 1.0 + soft) {
      const away = std.normalize(pebble.xy.sub(bead.xy).div(pebble.zw))
      const along = std.dot(through, away)
      const side = std.dot(through, d.vec2f(-away.y, away.x))
      const width = std.mix(0.62, 0.13, std.smoothstep(-0.7, 0.72, along))
      const focus = std.exp((side * side) / (-width * width)) * (0.2 / width) * std.smoothstep(-0.9, 0.55, along)
      const fan = d.vec3f(0.91, 0.87, 0.83).sub(along)
      const cut = std.smoothstep(d.vec3f(-0.03), d.vec3f(0.1), fan)
      const pool = std.mix(tint.xyz, d.vec3f(1.0), 0.3).mul(cut.mul(focus * 3.4)).add(tint.xyz.mul(0.24))
      passed = passed.mul(std.mix(pool, d.vec3f(1.0), std.smoothstep(1.0 - soft, 1.0 + soft, out)))
    }
  }

  // The stone.
  const range = 46.0 + 250.0 * strength
  const nearness = 1.0 / (1.0 + (span * span) / (range * range))
  const direct = strength * 2.8 * nearness * nearness
  const grain = bumps(point.mul(1.3)).mul(0.028)
  const relief = std.clamp(1.0 + std.dot(grain, toBead) / BEAD_HEIGHT, 0.45, 1.7)
  const ground = srgbEotf(pictureAt(css, 0.0))
  const print = std.smoothstep(0.18, 0.6, std.min(ground.x, ground.y))
  const stone = d.vec3f(0.27, 0.235, 0.33)
  const received = color.mul(direct)
  let lit = ground.add(received.mul(passed).mul(stone).mul(relief)).add(color.mul(stone).mul(strength * 0.07))

  // The groove rises as the light grows.
  const run = groove.z - groove.x
  const t = std.clamp((point.x - groove.x) / run, 0.0, 1.0)
  const eased = t * t * (3.0 - 2.0 * t)
  const slope = (6.0 * t * (1.0 - t) * (groove.w - groove.y)) / run
  const beside = point.x - std.clamp(point.x, groove.x, groove.z)
  const off = (point.y - std.mix(groove.y, groove.w, eased)) / std.sqrt(1.0 + slope * slope)
  const gap = std.length(d.vec2f(beside, off))
  const inGroove = 1.0 - std.smoothstep(6.5, 7.5, gap)
  const wall = std.clamp(off / 7.0, -1.0, 1.0)
  const isPassed = std.smoothstep(6.0, -6.0, point.x - bead.x)
  const carved = d.vec3f(0.006, 0.005, 0.01)
    .add(received.mul(stone).mul(0.22 + 0.5 * std.max(wall * std.clamp(toBead.y / -26.0, -1.0, 1.0), 0.0)))
    .add(color.mul(strength * isPassed * 0.5 * (1.0 - wall * wall)))
  lit = std.mix(lit, d.vec3f(0.92), print)
  lit = std.mix(lit, carved, inGroove)
  const lip = std.smoothstep(6.5, 7.5, gap) * (1.0 - std.smoothstep(7.5, 9.0, gap))
  lit = lit.add(received.mul(lip * 0.16))

  // The glass.
  if (cover > 0.0) {
    const out = std.min(std.length(local), 1.0)
    const dome = std.sqrt(std.max(1.0 - out * out, 0.0))
    const label = srgbEotf(pictureAt(centre.add(point.sub(centre).mul(1.0 - 0.09 * (1.0 - dome))).mul(scale), 0.0))
    const ink = std.smoothstep(0.25, 0.7, std.min(label.x, std.min(label.y, label.z)))
    const toward = std.normalize(bead.xy.sub(centre))
    const normal = std.normalize(d.vec3f(local.mul(0.9), dome * 0.75 + 0.12))
    const ray = std.normalize(d.vec3f(toBead, BEAD_HEIGHT - 6.0 - 10.0 * dome))
    const half = std.normalize(ray.add(d.vec3f(0.0, 0.0, 1.0)))
    const shine = std.pow(std.max(std.dot(normal, half), 0.0), 220.0) * 3.0 + std.pow(std.max(std.dot(normal, half), 0.0), 26.0) * 0.12
    const far = std.max(-std.dot(local, toward), 0.0)
    const gathered = std.smoothstep(0.55, 0.95, far) * std.smoothstep(1.0, 0.9, out) * 1.15 + 0.13 * (1.0 - out * 0.5)
    const rim = std.smoothstep(0.8, 1.0, out)
    const near = 1.0 / (1.0 + std.dot(centre.sub(bead.xy), centre.sub(bead.xy)) / (range * range))
    const inner = strength * 1.7 * near * near
    const sky = std.smoothstep(0.35, 0.95, std.dot(normal, std.normalize(d.vec3f(-0.45, -0.75, 0.5)))) * 0.05
    const body = label.mul(1.0 - ink)
      .add(glass.mul(color).mul(inner * gathered))
      .add(glass.mul(0.03 * rim + sky))
      .add(glass.mul(color).mul(rim * inner * 0.3))
    const lettered = std.mix(body, d.vec3f(0.82).add(color.mul(inner * 0.5)), ink)
    const surface = lettered.add(color.mul(shine * strength * std.sqrt(near)))
    lit = std.mix(lit, surface, cover)
  }

  // The bead and its halo.
  const halo = strength * 0.5 / (1.0 + (span * span) / 300.0)
  lit = lit.add(color.mul(halo * halo * 1.6))
  const onBead = 1.0 - std.smoothstep(bead.z - 0.6, bead.z + 0.4, span)
  const core = 1.0 - (span * span) / (bead.z * bead.z)
  const spot = 1.0 - std.smoothstep(1.0, 5.5, std.length(point.sub(bead.xy).add(d.vec2f(4.5, 5.0))))
  const cold = d.vec3f(0.1, 0.095, 0.13).add(0.16 * core + 0.5 * spot)
  const hot = color.mul(1.3).add(1.5 * std.max(core, 0.0) + 0.1)
  lit = std.mix(lit, std.mix(cold, hot, std.smoothstep(0.0, 0.1, strength)), onBead)
  const ring = std.smoothstep(bead.z + 4.0, bead.z + 4.8, span) * (1.0 - std.smoothstep(bead.z + 7.0, bead.z + 7.8, span))
  lit = std.mix(lit, d.vec3f(0.85), ring * u.bead.w)

  const toned = tone(lit)
  const dither = (hash(std.floor(input.position.xy)) - 0.5) / 255.0
  return encodeSurfaceOutput(std.max(toned.add(std.sqrt(std.max(toned, d.vec3f(0.0))).mul(dither * 2.0)), d.vec3f(0.0)), 1.0, input.uv)
})

export default defineManifestMaterial({
  name: 'dimmer-pebbles',
  sampleViewFormat: 'rgba8unorm',
  doubleSided: false,
  depthTest: true,
  depthWrite: false,
  uniforms: {
    schema: PebbleUniforms,
    layout: uniformsLayout,
    initial: {
      bead: [0, 0, 15, 0],
      light: [1, 0.5, 0.1, 0],
      groove: [0, 0, 1, 0],
      scale: [1, 0, 0, 0],
      pebbles: Array.from({ length: PEBBLES }, () => d.vec4f(-1000, -1000, 1, 1)),
      tints: Array.from({ length: PEBBLES }, () => d.vec4f(1, 1, 1, 0)),
    },
  },
  vertex,
  fragment,
})
