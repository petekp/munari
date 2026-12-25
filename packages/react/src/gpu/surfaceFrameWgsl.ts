// Frame uniforms in WGSL — the per-draw frame block that the unlit Surface
// shader and the shadow shaders bind at @group(0) @binding(0). A compiled
// material carries the same layout from SurfaceFrameUniforms
// (packages/cli/src/author.ts).
//
// The law: the struct spans FRAME_UNIFORM_BYTES (gpuGeometry.ts), and the
// frame ring in webgpu.ts and the mask writer in surfaceSilhouetteShadow.ts
// fill it by float index, so a field moves only together with both writers and the compiled layout.
//
// The fault: the shadow shaders kept their own copy, which was left without
// paintOrigin when the Surface shaders gained it.
//
// Ownership: this module imports nothing, so the shadow-mask probe can load
// surfaceShadowConstants.ts without the engine.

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
  // x: 1 while deformed. y: 1 where the capture carries its rounded corners in alpha.
  // zw: the box's share of the texture (GpuDrawItem.surfaceShare).
  _r1: vec4f,
  paintOrigin: vec4f,
};
`
