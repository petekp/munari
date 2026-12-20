// Stress materials (/gpu) manifests — the two WGSL materials the texture checks sample through.
//
// Owns the shared frame struct and the sampled-texture and external-video Material Manifests built on `unlitSurfaceManifest`.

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

export const sampledTextureManifest: MaterialManifest = {
  ...unlitSurfaceManifest,
  name: 'stress-sampled-texture',
  wgsl: `${FRAME_STRUCT_WGSL}
@group(1) @binding(1) var sampledTex: texture_2d<f32>;
@group(1) @binding(2) var sampledSampler: sampler;
@fragment
fn fsMain(input: VertexOutput) -> @location(0) vec4f {
  let c = textureSampleLevel(sampledTex, sampledSampler, vec2f(input.uv.x, 1.0 - input.uv.y), 0.0);
  return vec4f(c.rgb * c.a, c.a);
}
`,
}

export const externalVideoManifest: MaterialManifest = {
  ...unlitSurfaceManifest,
  name: 'stress-external-video',
  wgsl: `${FRAME_STRUCT_WGSL}
@group(1) @binding(4) var mediaSampler: sampler;
@group(1) @binding(5) var videoTex: texture_external;
@fragment
fn fsMain(input: VertexOutput) -> @location(0) vec4f {
  let c = textureSampleBaseClampToEdge(videoTex, mediaSampler, vec2f(input.uv.x, 1.0 - input.uv.y));
  return vec4f(c.rgb * c.a, c.a);
}
`,
}
