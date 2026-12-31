// Drag light material — the panel's picture, lit by the slider's fill and shaded
// behind its raised controls.
//
// The fill is a row of small lamps. Each point of the panel asks every lamp
// whether a raised box stands between them: the line to the lamp climbs, so a
// box blocks it only up to the box's own height, and the edge of the shadow
// softens with distance.
//
// Ownership: DragLight.tsx measures the boxes. Nothing here reads the page.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import {
  createMaterialUniformLayout,
  defineManifestMaterial,
  encodeSurfaceOutput,
  sampleSurfaceLinear,
  surfaceLayout,
} from '@petepetrash/munari-cli/author'

/** The thumb, the two buttons and the color input. */
const BOXES = 4
const LAMPS = 8
/** CSS px above the panel. Taller than every box, so a shadow ends. */
const LAMP_HEIGHT = 18
/** CSS px at which a lamp has lost three quarters of its light. */
const REACH = 46
const AMBIENT = 0.5
const GAIN = 5
/** The fill length, in CSS px, that gives the gain above. */
const FULL_LENGTH = 292

const DragLightUniformsSchema = d.struct({
  // [x, y, w, h] in CSS px from the panel's top left
  fill: d.vec4f,
  // linear [r, g, b, 0]
  color: d.vec4f,
  // [x, y, w, h] of each raised box
  boxes: d.arrayOf(d.vec4f, BOXES),
  // [corner radius, height, 0, 0] of each raised box
  shapes: d.arrayOf(d.vec4f, BOXES),
})

const uniformsLayout = createMaterialUniformLayout(DragLightUniformsSchema)

const boxDistance = tgpu.fn([d.vec2f, d.vec4f, d.f32], d.f32)((point, box, radius) => {
  'use gpu'
  const half = box.zw.mul(0.5)
  const q = std.abs(point.sub(box.xy).sub(half)).sub(half).add(radius)
  return std.length(std.max(q, d.vec2f(0.0))) + std.min(std.max(q.x, q.y), 0.0) - radius
})

const vertex = tgpu.vertexFn({
  in: { position: d.location(0, d.vec3f), uv: d.location(1, d.vec2f) },
  out: { pos: d.builtin.position, uv: d.vec2f },
})((input) => {
  'use gpu'
  return { pos: surfaceLayout.$.frame.mvp.mul(d.vec4f(input.position, 1.0)), uv: input.uv }
})

const fragment = tgpu.fragmentFn({
  in: { uv: d.vec2f },
  out: d.vec4f,
})((input) => {
  'use gpu'
  const u = uniformsLayout.$.u
  const size = surfaceLayout.$.frame.size
  const picture = sampleSurfaceLinear(input.uv)
  const point = d.vec2f(input.uv.x, 1.0 - input.uv.y).mul(size)

  let level = d.f32(0.0)
  let rim = d.f32(0.0)
  let outward = d.vec2f(0.0, 0.0)
  for (let i = 0; i < BOXES; i++) {
    const box = u.boxes[i]
    const away = boxDistance(point, box, u.shapes[i].x)
    if (away < 0.0) {
      level = u.shapes[i].y
      rim = std.smoothstep(-4.0, 0.0, away)
      outward = std.normalize(point.sub(box.xy).sub(box.zw.mul(0.5)).add(1e-3))
    }
  }

  let light = d.f32(0.0)
  for (let s = 0; s < LAMPS; s++) {
    const lamp = d.vec2f(u.fill.x + (u.fill.z * (d.f32(s) + 0.5)) / LAMPS, u.fill.y + u.fill.w * 0.5)
    const toLamp = lamp.sub(point)
    const distanceSquared = std.dot(toLamp, toLamp)
    const span = std.sqrt(distanceSquared)
    const nearness = 1.0 / (1.0 + distanceSquared / (REACH * REACH))
    let open = d.f32(1.0)
    for (let i = 0; i < BOXES; i++) {
      const box = u.boxes[i]
      const height = u.shapes[i].y
      if (height > level) {
        const blockedUntil = std.min((height - level) / (LAMP_HEIGHT - level), 1.0)
        const nearest = std.clamp(
          std.dot(box.xy.add(box.zw.mul(0.5)).sub(point), toLamp) / std.max(distanceSquared, 1e-3),
          0.0,
          blockedUntil,
        )
        const gap = boxDistance(point.add(toLamp.mul(nearest)), box, u.shapes[i].x)
        const softness = 1.0 + 0.3 * nearest * span
        open *= std.smoothstep(-softness, softness, gap)
      }
    }
    const facing = 1.0 + 2.0 * rim * std.max(std.dot(outward, toLamp.div(std.max(span, 1e-3))), 0.0)
    light += nearness * nearness * open * facing
  }
  light *= (GAIN * u.fill.z) / (LAMPS * FULL_LENGTH)

  const onFill = std.select(d.f32(0.0), 1.0 - std.smoothstep(-0.5, 0.5, boxDistance(point, u.fill, u.fill.w * 0.5)), level === 0.0)
  const lit = picture.rgb.mul(u.color.rgb.mul(light).add(AMBIENT)).add(u.color.rgb.mul(onFill * 0.6))
  return encodeSurfaceOutput(lit, picture.a, input.uv)
})

export default defineManifestMaterial({
  name: 'drag-light',
  sampleViewFormat: 'rgba8unorm',
  doubleSided: false,
  depthTest: true,
  depthWrite: false,
  uniforms: {
    schema: DragLightUniformsSchema,
    layout: uniformsLayout,
    initial: {
      fill: [0, 0, 0, 8],
      color: [1, 0.4, 0.05, 0],
      boxes: Array.from({ length: BOXES }, () => d.vec4f(0, 0, 0, 0)),
      shapes: Array.from({ length: BOXES }, () => d.vec4f(0, 0, 0, 0)),
    },
  },
  vertex,
  fragment,
})
