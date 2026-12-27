// Corner masks — how much of a pixel a rounded box covers, as TypeGPU functions
// a /gpu material inlines. `author.ts` applies them to a Surface's own size and
// radii and publishes them; this module reads no binding.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'

/** The radius of the corner nearest to `point`, from the center with y up, out of CSS corner `radii`. */
export const cornerRadiusAt = tgpu.fn([d.vec2f, d.vec4f], d.f32)((point, radii) => {
  'use gpu'
  const left = std.select(radii.w, radii.x, point.y > 0.0)
  const right = std.select(radii.z, radii.y, point.y > 0.0)
  return std.select(right, left, point.x < 0.0)
})

/** Signed-distance rounded-corner mask over logical surface `size` and CSS corner `radii`. */
export const surfaceRadiusMask = tgpu.fn([d.vec2f, d.vec2f, d.vec4f], d.f32)((uv, size, radii) => {
  'use gpu'
  const point = uv.sub(0.5).mul(size)
  const radius = cornerRadiusAt(point, radii)
  const dBox = std.abs(point).sub(size.mul(0.5)).add(d.vec2f(radius))
  const outside = std.max(dBox, d.vec2f(0.0))
  const dist = std.min(std.max(dBox.x, dBox.y), 0.0) + std.length(outside) - radius
  // The edge width comes from the gradient's direction, because dpdx(dist)
  // reads √2 at a square corner whose quad neighbours lie outside the box
  // (packages/react/src/lib/surfaceRadius.ts).
  const gradient = std.normalize(outside.add(std.step(dBox.yx, dBox).mul(1e-6)))
  const folded = std.abs(point)
  const edge = std.max(std.length(d.vec2f(std.dot(gradient, std.dpdx(folded)), std.dot(gradient, std.dpdy(folded)))), 1e-4)
  // Coverage of one pixel: 1 at a centre half a pixel inside the edge, as the page paints it.
  return std.clamp(0.5 - dist / edge, 0.0, 1.0)
})

/**
 * Premultiplied `color` with the corner mask applied as coverage: alpha becomes
 * min(color.a, mask). A capture of an element that rounds its own background
 * already carries the arc in alpha, so a product would cover it twice.
 */
export const applyCornerMask = tgpu.fn([d.vec4f, d.f32], d.vec4f)((color, mask) => {
  'use gpu'
  return color.mul(std.min(d.f32(1.0), mask / std.max(color.w, d.f32(1e-4))))
})
