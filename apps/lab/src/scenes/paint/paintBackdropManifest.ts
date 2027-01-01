// Paint backdrop manifest — draws the live 2D MS Paint pixel canvas into the
// WebGPU scene at `z = 0` (`renderOrder = -1`) so opaque shapes cast real
// shadows onto the painting and transmissive glass shapes refract painted
// pixels underneath them.
//
// The law: zero loops in the fragment shader (`shader-loops/no-fragment-loop`).
// Samples with `textureSampleLevel(..., 0.0)` and `filter: 'nearest'` so pixel
// art stays razor sharp at every zoom level.
//
// Ownership: `PaintStage.tsx` feeds the `createGpuDataTexture('rgba8unorm')`
// view whenever the 2D canvas changes.

import { unlitSurfaceManifest, type MaterialManifest } from '@petepetrash/munari/gpu'

const FRAME_STRUCT_WGSL = `
struct Frame {
  mvp: mat4x4f,
  modelWorld: mat4x4f,
  size: vec2f,
  viewport: vec2f,
  radii: vec4f,
};
struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
};
@group(0) @binding(0) var<uniform> frame: Frame;
@vertex
fn vsMain(@location(0) position: vec3f, @location(1) uv: vec2f) -> VertexOutput {
  return VertexOutput(frame.mvp * vec4f(position, 1.0), uv);
}
`

export const paintBackdropManifest: MaterialManifest = {
  ...unlitSurfaceManifest,
  name: 'paint-backdrop',
  wgsl: `${FRAME_STRUCT_WGSL}
@group(1) @binding(1) var rasterTex: texture_2d<f32>;
@group(1) @binding(2) var rasterSampler: sampler;
@fragment
fn fsMain(input: VertexOutput) -> @location(0) vec4f {
  let c = textureSampleLevel(rasterTex, rasterSampler, vec2f(input.uv.x, 1.0 - input.uv.y), 0.0);
  return vec4f(c.rgb * c.a, c.a);
}
`,
}
