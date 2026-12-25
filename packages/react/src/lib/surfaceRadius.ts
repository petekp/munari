// The corner mask in TSL — the shader half of the corner SDF. The JS half,
// `surfaceRadiusSd` and the radii it enforces, lives in @munari/core, which
// stays renderer-free. The two are twins by contract: the conformance suite
// pins the JS SDF, and this node must compute the same distance so a ray and
// a fragment agree about where a corner ends.

import type { Node } from 'three/webgpu'
import { dFdx, dFdy, dot, float, normalize, step, vec2 } from 'three/tsl'

/**
 * Signed distance in source CSS px from `point`, measured from the centre, to
 * the rounded rectangle's edge, negative inside, and the distance's gradient
 * in the corner's quadrant, where both coordinates are positive.
 * `radii` is (top-left, top-right, bottom-right, bottom-left) in CSS px;
 * `size` is the source's CSS size.
 */
function surfaceRadiusDistance(point: Node<'vec2'>, size: Node<'vec2'>, radii: Node<'vec4'>) {
  // +y is the content's top, because the capture uploads with flipY.
  const left = point.y.greaterThan(0).select(radii.x, radii.w)
  const right = point.y.greaterThan(0).select(radii.y, radii.z)
  const radius = point.x.lessThan(0).select(left, right)
  const box = point.abs().sub(size.mul(0.5)).add(vec2(radius))
  const outside = box.max(0)
  const distance = box.x.max(box.y).min(0).add(outside.length()).sub(radius)
  // Inside, the nearer side; the nudge leaves an outside direction unchanged.
  const nearerSide = step(box.yx, box)
  const gradient = normalize(outside.add(nearerSide.mul(1e-6)))
  return { distance, gradient }
}

// The ramp is one device pixel wide across the edge, as the page paints it. A
// 2-pixel ramp lightened the outermost pixel. `fwidth` widens it along an arc,
// and `dFdx(distance)` widens it at a square corner, where a quad neighbour
// lies outside the box (gate:handoff-fidelity, 2026-12-05 and 2026-12-06).
/**
 * Rounded-corner coverage for a Surface: 1 inside, 0 outside, antialiased over
 * one pixel at any capture density. `radii` is top-left, top-right,
 * bottom-right, bottom-left, in the units of `size`. Pass the mesh UV
 * unmirrored, and apply the result with `applyCornerMask`.
 */
export function surfaceRadiusMask(
  coordinates: Node<'vec2'>,
  size: Node<'vec2'>,
  radii: Node<'vec4'>,
): Node<'float'> {
  const point = coordinates.sub(0.5).mul(size)
  const { distance, gradient } = surfaceRadiusDistance(point, size, radii)
  const folded = point.abs()
  const edge = vec2(dot(gradient, dFdx(folded)), dot(gradient, dFdy(folded))).length().max(1e-4)
  return float(0.5).sub(distance.div(edge)).clamp(0, 1)
}

// Coverage applies to encoded color because the canvas blends there. The lesser
// alpha, not a product: a capture of an element that rounds its own background
// already holds the arc, and a product covers it twice.
/**
 * Applies a corner mask to premultiplied, sRGB-encoded `color`: its alpha
 * becomes the lesser of `color.a` and `mask`, and its color scales with it.
 * Pass a capture sample as it is, and linear color through
 * `encodeSurfaceColor`.
 */
export function applyCornerMask(color: Node<'vec4'>, mask: Node<'float'>): Node<'vec4'> {
  return color.mul(mask.div(color.a.max(1e-4)).min(1))
}
