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

/**
 * Corner coverage for a Surface: 1 inside, 0 outside, with one fragment of
 * antialiased edge. Analytic, so a corner stays crisp at every capture
 * density. Apply it to a color with `applyCornerMask`.
 *
 * A fragment whose centre is half a pixel inside the edge is fully covered,
 * as the page paints it. A ramp over two fragments, smoothstep(-edge, edge),
 * left that fragment at 0.84 and lightened every Surface's outermost device
 * pixel at a handoff: a #d4d4d4 border read 212 on the page and 219 in the
 * scene (gate:handoff-fidelity, 2026-12-05).
 *
 * The ramp divides by the distance's gradient length, so it is one pixel
 * wide across the edge at every angle. `fwidth` sums the two derivatives
 * and widened the ramp by up to √2 along an arc, which left a control's arc
 * up to 18 levels lighter than the page (same gate, same day).
 *
 * The gradient's length in device px comes from the gradient's direction and
 * the derivatives of the position, not from `dFdx(distance)`. A derivative
 * differences the distance across a 2×2 quad of fragments. At a square
 * corner pixel whose quad neighbours lie outside the box, the distance turns
 * a corner between them, so both derivatives read one pixel and the ramp
 * widened by √2. The corner pixel then drew 23 levels off the page
 * (gate:handoff-fidelity fixture/root, form corners on odd device pixels,
 * DPR 1 and 2, 2026-12-06).
 *
 * Read it with the unmirrored mesh UV.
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

/**
 * Premultiplied `color` in the sRGB encoding with the corner mask applied as
 * coverage: its alpha becomes the lesser of `color.a` and `mask`, and its
 * color scales with it. Coverage blends where the canvas blends, on encoded
 * color: applied to linear color, a round card's arcs differed from the page
 * by Δ10 at device scale 1, against Δ2 encoded (m2, 2026-12-06). Pass a
 * capture sample as sampled, and linear color through `encodeSurfaceColor`.
 *
 * The capture and the mask can both carry the same corner. An element that
 * rounds its own background is captured with its arc already antialiased in
 * alpha; multiplying that by the mask squared the coverage along the arc, and
 * a control's border pixel read 210 on the page and 237 in the scene
 * (gate:handoff-fidelity, 2026-12-05). Where the capture is opaque outside
 * the arc, because the content root paints the page background, the mask
 * alone shapes the corner.
 */
export function applyCornerMask(color: Node<'vec4'>, mask: Node<'float'>): Node<'vec4'> {
  return color.mul(mask.div(color.a.max(1e-4)).min(1))
}
