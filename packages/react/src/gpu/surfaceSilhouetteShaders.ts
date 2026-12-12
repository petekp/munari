// Silhouette shadow shaders — separable mask blur and premultiplied composite.
// Both shaders load with the deformed shadow; analytic shadows use their own pass.

import { ALPHA_DISCARD_FLOOR } from '@munari/core'
import { FRAME_UNIFORMS_WGSL } from './surfaceShadowConstants'

export const BLUR_WGSL = /* wgsl */ `
struct BlurParams {
  stepAndRadius: vec4f, // [dirX, dirY, radiusUv, 0]
};
@group(0) @binding(0) var<uniform> params: BlurParams;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var srcTex: texture_2d<f32>;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vsBlur(@builtin(vertex_index) vid: u32) -> VsOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var u = array<vec2f, 3>(vec2f(0.0, 1.0), vec2f(2.0, 1.0), vec2f(0.0, -1.0));
  var out: VsOut;
  out.pos = vec4f(p[vid], 0.0, 1.0);
  out.uv = u[vid];
  return out;
}

@fragment
fn fsBlur(@location(0) uv: vec2f) -> @location(0) vec4f {
  let stepDir = params.stepAndRadius.xy;
  let radiusUv = params.stepAndRadius.z;
  var acc = 0.0;
  var wsum = 0.0;
  for (var i = 0; i < 29; i = i + 1) {
    let t = (f32(i) - 14.0) / 14.0;
    let s = t * 3.0;
    let w = exp(-0.5 * s * s);
    let suv = clamp(uv + stepDir * (t * radiusUv), vec2f(0.0), vec2f(1.0));
    acc = acc + textureSampleLevel(srcTex, samp, suv, 0.0).r * w;
    wsum = wsum + w;
  }
  let v = acc / max(wsum, 1e-5);
  return vec4f(v, v, v, v);
}
`

export const COMPOSITE_WGSL = /* wgsl */ `${FRAME_UNIFORMS_WGSL}
struct SilhouetteUniforms {
  colorAlpha: vec4f,
};
@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var maskTex: texture_2d<f32>;
@group(1) @binding(0) var<uniform> u: SilhouetteUniforms;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vsComp(@location(0) position: vec3f, @location(1) uv: vec2f) -> VsOut {
  var out: VsOut;
  out.pos = frame.mvp * vec4f(position, 1.0);
  out.uv = vec2f(uv.x, 1.0 - uv.y);
  return out;
}

@fragment
fn fsComp(@location(0) uv: vec2f) -> @location(0) vec4f {
  let m = textureSample(maskTex, samp, uv).r;
  let a = clamp(m * u.colorAlpha.a, 0.0, 1.0);
  if (a < ${ALPHA_DISCARD_FLOOR}) {
    discard;
  }
  return vec4f(u.colorAlpha.rgb * a, a);
}
`
