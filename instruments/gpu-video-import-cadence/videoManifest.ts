// Video material for the video probes — a `@group(1)` video slot sampled `taps`
// times per pixel through `texture_external` or an `rgba8unorm` copy. `bent`
// lifts each vertex along a sine of x in the vertex shader and declares
// `deformsVertices`, so the card casts the silhouette shadow through the
// manifest's mask pipeline, which binds the same video slot.
import { unlitSurfaceManifest, type MaterialManifest } from '@petepetrash/munari/gpu'

export type SlotKind = 'external' | 'copy'

export function videoManifest(kind: SlotKind, taps: number, bent = false): MaterialManifest {
  const decl = kind === 'external' ? 'texture_external' : 'texture_2d<f32>'
  const sample =
    kind === 'external'
      ? 'textureSampleBaseClampToEdge(videoTex, mediaSampler, uv + offset)'
      : 'textureSampleLevel(videoTex, mediaSampler, uv + offset, 0.0)'
  return {
  ...unlitSurfaceManifest,
  name: `import-cadence-${kind}-k${taps}${bent ? '-bent' : ''}`,
  deformsVertices: bent,
  wgsl: `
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
@group(1) @binding(1) var mediaSampler: sampler;
@group(1) @binding(2) var videoTex: ${decl};
@vertex
fn vsMain(@location(0) position: vec3f, @location(1) uv: vec2f) -> VertexOutput {
  let lifted = vec3f(position.xy, position.z + ${bent ? '12.0 * sin(position.x / 40.0)' : '0.0'});
  return VertexOutput(frame.mvp * vec4f(lifted, 1.0), uv);
}
@fragment
fn fsMain(input: VertexOutput) -> @location(0) vec4f {
  let uv = vec2f(input.uv.x, 1.0 - input.uv.y);
  var c = vec4f(0.0);
  for (var t = 0u; t < ${taps}u; t++) {
    let offset = vec2f(f32(t) * 0.0021, f32(t) * -0.0013);
    c += ${sample};
  }
  c /= ${taps}.0;
  return vec4f(c.rgb * c.a, c.a);
}
`,
  }
}
