// External video probe materials — the sampled-video, copied-video, poster,
// blend and atlas manifests the fixture draws, and the atlas downsample shader.
import { unlitSurfaceManifest, type MaterialManifest } from '@petepetrash/munari/gpu'

export interface VideoCropUniforms {
  readonly uMin: number
  readonly vMin: number
  readonly uMax: number
  readonly vMax: number
}

export interface BlendUniforms {
  readonly videoOpacity: number
  readonly posterOpacity: number
}

export const CROP_DEFAULT: VideoCropUniforms = { uMin: 0, vMin: 0, uMax: 1, vMax: 1 }

const cropUniformSpec: MaterialManifest<VideoCropUniforms>['customUniforms'] = {
  byteSize: 16,
  initial: CROP_DEFAULT,
  pack(v, view, base) {
    view.setFloat32(base, v.uMin, true)
    view.setFloat32(base + 4, v.vMin, true)
    view.setFloat32(base + 8, v.uMax, true)
    view.setFloat32(base + 12, v.vMax, true)
  },
}

const FRAME_STRUCT_WGSL = `
struct Frame {
  mvp: mat4x4f,
  modelWorld: mat4x4f,
  size: vec2f,
  viewport: vec2f,
  radii: vec4f,
};
struct Crop {
  rect: vec4f,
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
fn croppedVideoUv(uv: vec2f, rect: vec4f) -> vec2f {
  let topDown = vec2f(uv.x, 1.0 - uv.y);
  return mix(rect.xy, rect.zw, topDown);
}
`

export const externalVideoManifest: MaterialManifest<VideoCropUniforms> = {
  ...unlitSurfaceManifest,
  name: 'probe-external-video',
  customUniforms: cropUniformSpec,
  wgsl: `${FRAME_STRUCT_WGSL}
@group(1) @binding(0) var<uniform> crop: Crop;
@group(1) @binding(4) var mediaSampler: sampler;
@group(1) @binding(5) var videoTex: texture_external;

@fragment
fn fsMain(input: VertexOutput) -> @location(0) vec4f {
  let c = textureSampleBaseClampToEdge(videoTex, mediaSampler, croppedVideoUv(input.uv, crop.rect));
  return vec4f(c.rgb * c.a, c.a);
}
`,
}

export const copyVideoManifest: MaterialManifest<VideoCropUniforms> = {
  ...unlitSurfaceManifest,
  name: 'probe-copy-video',
  customUniforms: cropUniformSpec,
  wgsl: `${FRAME_STRUCT_WGSL}
@group(1) @binding(0) var<uniform> crop: Crop;
@group(1) @binding(4) var mediaSampler: sampler;
@group(1) @binding(5) var videoTex: texture_2d<f32>;

@fragment
fn fsMain(input: VertexOutput) -> @location(0) vec4f {
  let c = textureSampleLevel(videoTex, mediaSampler, croppedVideoUv(input.uv, crop.rect), 0.0);
  return vec4f(c.rgb * c.a, c.a);
}
`,
}

export const posterFallbackManifest: MaterialManifest<VideoCropUniforms> = {
  ...unlitSurfaceManifest,
  name: 'probe-poster-fallback',
  customUniforms: cropUniformSpec,
  wgsl: `${FRAME_STRUCT_WGSL}
@group(1) @binding(0) var<uniform> crop: Crop;
@group(1) @binding(3) var posterTex: texture_2d<f32>;
@group(1) @binding(4) var mediaSampler: sampler;

@fragment
fn fsMain(input: VertexOutput) -> @location(0) vec4f {
  let topDown = vec2f(input.uv.x, 1.0 - input.uv.y);
  let c = textureSampleLevel(posterTex, mediaSampler, topDown, 0.0);
  return vec4f(c.rgb * c.a, c.a);
}
`,
}

export const blendedPosterVideoManifest: MaterialManifest<BlendUniforms> = {
  ...unlitSurfaceManifest,
  name: 'probe-blended-poster-video',
  customUniforms: {
    byteSize: 16,
    initial: { videoOpacity: 0, posterOpacity: 1 },
    pack(v, view, base) {
      view.setFloat32(base, v.videoOpacity, true)
      view.setFloat32(base + 4, v.posterOpacity, true)
    },
  },
  wgsl: `
struct Frame {
  mvp: mat4x4f,
  modelWorld: mat4x4f,
  size: vec2f,
  viewport: vec2f,
  radii: vec4f,
};
struct Blend {
  videoOpacity: f32,
  posterOpacity: f32,
};
struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
};
@group(0) @binding(0) var<uniform> frame: Frame;
@group(1) @binding(0) var<uniform> blend: Blend;
@group(1) @binding(3) var posterTex: texture_2d<f32>;
@group(1) @binding(4) var mediaSampler: sampler;
@group(1) @binding(5) var videoTex: texture_external;

@vertex
fn vsMain(@location(0) position: vec3f, @location(1) uv: vec2f) -> VertexOutput {
  return VertexOutput(frame.mvp * vec4f(position, 1.0), uv);
}

@fragment
fn fsMain(input: VertexOutput) -> @location(0) vec4f {
  let topDown = vec2f(input.uv.x, 1.0 - input.uv.y);
  let p = textureSampleLevel(posterTex, mediaSampler, topDown, 0.0);
  let v = textureSampleBaseClampToEdge(videoTex, mediaSampler, topDown);
  let va = v.a * blend.videoOpacity;
  let pa = p.a * blend.posterOpacity * (1.0 - va);
  let a = va + pa;
  return vec4f(v.rgb * va + p.rgb * pa, a);
}
`,
}

export const atlasReaderManifest: MaterialManifest = {
  ...unlitSurfaceManifest,
  name: 'probe-atlas-reader',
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
@group(1) @binding(1) var atlasTex: texture_2d<f32>;
@group(1) @binding(2) var atlasSampler: sampler;

@vertex
fn vsMain(@location(0) position: vec3f, @location(1) uv: vec2f) -> VertexOutput {
  return VertexOutput(frame.mvp * vec4f(position, 1.0), uv);
}

@fragment
fn fsMain(input: VertexOutput) -> @location(0) vec4f {
  let topDown = vec2f(input.uv.x, 1.0 - input.uv.y);
  let c = textureSampleLevel(atlasTex, atlasSampler, topDown, 0.0);
  return vec4f(c.rgb * c.a, c.a);
}
`,
}

export const ATLAS_DOWNSAMPLE_WGSL = `
@group(0) @binding(0) var sourceSampler: sampler;
@group(0) @binding(1) var source: texture_external;
struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
};
@vertex
fn vsMain(@builtin(vertex_index) index: u32) -> Vertex {
  let uv = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return Vertex(vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0), uv);
}
@fragment
fn fsMain(v: Vertex) -> @location(0) vec4f {
  return textureSampleBaseClampToEdge(source, sourceSampler, v.uv);
}
`
