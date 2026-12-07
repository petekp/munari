// Surface radius mask in WGSL — the one corner coverage every WebGPU pass
// that draws a Surface's silhouette shares.
//
// The law: coverage is 1 at a fragment centre half a pixel inside the
// rounded rectangle's edge and ramps to 0 over one device pixel measured
// along the distance's gradient, the TSL twin in lib/surfaceRadius.ts
// (its comment carries the measurements). The ramp's width comes from the
// gradient's direction and the derivatives of the folded position, not from
// fwidth(distance): fwidth widens the ramp by up to √2 along an arc and at a
// square corner pixel.
//
// The fault: the silhouette shadow's mask pass kept its own copy with
// fwidth after the Surface pass moved to the gradient, so the shadow's
// silhouette was cut by a wider ramp than the Surface it sits under
// (2026-12-06; numbers in the commit that made this module).
//
// Ownership: gpuGeometry.ts puts it in the Surface shaders and
// surfaceShadowConstants.ts in the shadow mask pass; neither keeps a copy.

export const SURFACE_RADIUS_MASK_WGSL = /* wgsl */ `
fn surfaceRadiusMask(uv: vec2f, size: vec2f, radii: vec4f) -> f32 {
  let point = (uv - 0.5) * size;
  let left = select(radii.w, radii.x, point.y > 0.0);
  let right = select(radii.z, radii.y, point.y > 0.0);
  let radius = select(right, left, point.x < 0.0);
  let d = abs(point) - size * 0.5 + vec2f(radius);
  let outside = max(d, vec2f(0.0));
  let dist = min(max(d.x, d.y), 0.0) + length(outside) - radius;
  let gradient = normalize(outside + step(d.yx, d) * 1e-6);
  let folded = abs(point);
  let edge = max(length(vec2f(dot(gradient, dpdx(folded)), dot(gradient, dpdy(folded)))), 1e-4);
  return clamp(0.5 - dist / edge, 0.0, 1.0);
}
`
