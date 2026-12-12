// Shadow constants and WGSL shared by the cast shadow and the silhouette
// shadow, so `surfaceSilhouetteShadow.ts` never imports from `surfaceShadow.ts`.

import { ALPHA_DISCARD_FLOOR } from '@munari/core'
import type { GpuMaterial, ShadowMaskDraw } from './gpuDrawTypes'
import { SURFACE_RADIUS_MASK_WGSL } from './surfaceRadiusWgsl'

export const SHADOW_Z = -0.5
export const MAX_SHADOW_LAYERS = 5
export const SHADOW_UNIFORM_BYTES = 208

/**
 * The mask draw that runs a card's own vertex shader, for a material whose
 * shader moves its vertices. Every other card's mask draws the CPU geometry.
 */
export function shaderShadowMask(material: GpuMaterial | null | undefined): ShadowMaskDraw | undefined {
  return material?.deformsVertices ? material.shadowMask : undefined
}

export const FRAME_UNIFORMS_WGSL = /* wgsl */ `
struct FrameUniforms {
  mvp: mat4x4f,
  modelWorld: mat4x4f,
  size: vec2f,
  viewport: vec2f,
  radii: vec4f,
  camera: vec4f,
  keyPos: vec4f,
  keySize: vec4f,
  rimDir: vec4f,
  uvRect: vec4f,
  _r1: vec4f,
};
`

// The silhouette mask is the union of the card's coverage: each texel keeps the
// largest. Written without a blend, the last fragment won, so where a crumpled
// card overlapped itself its apron's triangles, which the mask cuts to 0,
// erased the box under them. gpu-studio's wad then shaded the bench 3 to 8
// levels where it shaded it 13 to 24 without a pad (gate:gpu-flight-handoff,
// m2, 2026-12-08).
const MAX_BLEND = { operation: 'max', srcFactor: 'one', dstFactor: 'one' } as const
export const SHADOW_MASK_TARGET = { format: 'r8unorm', blend: { color: MAX_BLEND, alpha: MAX_BLEND } } as const satisfies GPUColorTargetState

export const SHADOW_MASK_FRAG_WGSL = /* wgsl */ `${FRAME_UNIFORMS_WGSL}${SURFACE_RADIUS_MASK_WGSL}
@group(0) @binding(0) var<uniform> frame: FrameUniforms;

@fragment
fn fsShadowMask(@location(0) uv: vec2f) -> @location(0) vec4f {
  let m = surfaceRadiusMask(uv, frame.size, frame.radii);
  return vec4f(m, m, m, m);
}
`

export const SHADOW_MASK_FALLBACK_VERT_WGSL = /* wgsl */ `${FRAME_UNIFORMS_WGSL}
@group(0) @binding(0) var<uniform> frame: FrameUniforms;

struct MaskVsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vsShadowMask(@location(0) position: vec3f, @location(1) uv: vec2f) -> MaskVsOut {
  var out: MaskVsOut;
  out.pos = frame.mvp * vec4f(position, 1.0);
  out.uv = uv;
  return out;
}
`

export const SHADOW_WGSL = /* wgsl */ `${FRAME_UNIFORMS_WGSL}

struct ShadowUniforms {
  radii: vec4f,
  halfs: vec4f,
  info: vec4f,
  layerGeom: array<vec4f, 5>,
  layerColor: array<vec4f, 5>,
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var tex: texture_2d<f32>;
@group(1) @binding(0) var<uniform> u: ShadowUniforms;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vsMain(@location(0) position: vec3f, @location(1) uv: vec2f) -> VsOut {
  var out: VsOut;
  out.pos = frame.mvp * vec4f(position, 1.0);
  out.uv = uv;
  return out;
}

fn erfA(x: f32) -> f32 {
  let a = abs(x);
  let t = 1.0 / (1.0 + 0.3275911 * a);
  let poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  return sign(x) * (1.0 - poly * exp(-a * a));
}

fn rowIntervalX(yk: f32, halfC: vec2f, cr: vec4f) -> vec2f {
  var xMin = -halfC.x;
  let rL = select(cr.w, cr.x, yk >= 0.0);
  let yEdgeL = halfC.y - rL;
  if (abs(yk) > yEdgeL && rL > 0.001) {
    let dy = abs(yk) - yEdgeL;
    xMin = -halfC.x + (rL - sqrt(max(rL * rL - dy * dy, 0.0)));
  }
  var xMax = halfC.x;
  let rR = select(cr.z, cr.y, yk >= 0.0);
  let yEdgeR = halfC.y - rR;
  if (abs(yk) > yEdgeR && rR > 0.001) {
    let dy = abs(yk) - yEdgeR;
    xMax = halfC.x - (rR - sqrt(max(rR * rR - dy * dy, 0.0)));
  }
  return vec2f(xMin, xMax);
}

fn boxShadowCov(p: vec2f, halfC: vec2f, cr: vec4f, sigma: f32) -> f32 {
  let invS = 1.0 / max(1.41421356 * sigma, 0.35);
  let maxR = max(max(cr.x, cr.y), max(cr.z, cr.w));
  if (maxR <= 0.001) {
    let cx = 0.5 * (erfA((p.x + halfC.x) * invS) - erfA((p.x - halfC.x) * invS));
    let cy = 0.5 * (erfA((p.y + halfC.y) * invS) - erfA((p.y - halfC.y) * invS));
    return clamp(cx * cy, 0.0, 1.0);
  }
  let y0 = max(-halfC.y, p.y - 3.0 * sigma);
  let y1 = min(halfC.y, p.y + 3.0 * sigma);
  if (y1 <= y0) {
    return 0.0;
  }
  let stepY = (y1 - y0) * 0.125;
  var sum = 0.0;
  for (var k = 0u; k < 8u; k = k + 1u) {
    let yk = y0 + (f32(k) + 0.5) * stepY;
    let b = rowIntervalX(yk, halfC, cr);
    let sliceX = 0.5 * (erfA((p.x - b.x) * invS) - erfA((p.x - b.y) * invS));
    let dy = (yk - p.y) * invS;
    sum = sum + sliceX * exp(-dy * dy);
  }
  return clamp(sum * (stepY * invS * 0.5641895835), 0.0, 1.0);
}

@fragment
fn fsMain(@location(0) uv: vec2f) -> @location(0) vec4f {
  let baseP = (uv * 2.0 - 1.0) * u.halfs.xy;
  let layerCount = u32(clamp(u.info.x + 0.5, 0.0, 5.0));
  var acc = vec4f(0.0);
  for (var i = 0u; i < layerCount; i = i + 1u) {
    let g = u.layerGeom[i];
    let col = u.layerColor[i];
    let p = baseP - g.xy;
    let halfC = max(u.halfs.zw + vec2f(g.w), vec2f(1.0));
    let lim = min(halfC.x, halfC.y);
    let cr = clamp(select(vec4f(0.0), max(u.radii + vec4f(g.w), vec4f(0.0)), u.radii > vec4f(0.001)), vec4f(0.0), vec4f(lim));
    let cov = boxShadowCov(p, halfC, cr, g.z);
    let a = clamp(cov * col.a, 0.0, 1.0);
    acc = vec4f(acc.rgb + (1.0 - acc.a) * (col.rgb * a), acc.a + (1.0 - acc.a) * a);
  }
  if (acc.a < ${ALPHA_DISCARD_FLOOR}) {
    discard;
  }
  return acc;
}
`
