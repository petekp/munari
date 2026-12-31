// Surface draw state — the per-draw frame block, its bind group and the blend
// that the Surface, material and shadow draws share. A compiled material
// carries the same frame layout from SurfaceFrameUniforms
// (packages/cli/src/author.ts).
//
// The law: the struct spans FRAME_UNIFORM_BYTES, and the frame ring in
// webgpu.ts and the mask writer in surfaceSilhouetteShadow.ts fill it by float
// index, so a field moves only together with both writers and the compiled layout.
//
// The fault: the shadow shaders kept their own copy, which was left without
// paintOrigin when the Surface shaders gained it.
//
// Ownership: this module imports no code. The shadow-mask probe loads
// surfaceShadowConstants.ts without the engine through it, and the silhouette
// shadow, which loads on demand, shares it. When that shadow imported these
// from gpuGeometry.ts, the bundler split that file out of the entry and a page
// that uses a material downloaded 632 B more (2026-12-25).

import type { GpuRenderer } from './gpuGeometry'

// The authored frame (`SurfaceFrameUniforms`, packages/cli/src/author.ts) is
// 384 B, so one ring stride is 512 B. A new field goes at the end: a material
// compiled against a shorter frame then still reads its own fields in place,
// and WebGPU lets a binding be longer than the struct it feeds.
export const FRAME_UNIFORM_BYTES = 384

/** Premultiplied source over the page: the blend of every draw that lands Surface or shadow color (decisions.md #5). */
export const PREMULTIPLIED_BLEND: GPUBlendState = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
}

/**
 * Light that brightens encoded color. The draw's alpha is at least its
 * brightest channel, so it is valid premultiplied color over an empty canvas.
 */
export const SCREEN_BLEND: GPUBlendState = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
}

/** The layer of what an effect draws behind its card: under every card of its render order, and over their shadows at -1. */
export const BEHIND_LAYER = -0.5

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
  // x: 1 while deformed. y: 1 where the corner mask may read the capture's alpha (GpuDrawItem.cornersCarried).
  // zw: the box's share of the texture (GpuDrawItem.surfaceShare).
  _r1: vec4f,
  paintOrigin: vec4f,
  // Linear rgb.
  keyColor: vec4f,
  rimColor: vec4f,
  // SurfacePanelUniforms, one vec4f a field.
  panel: array<vec4f, 4>,
  // xyz: where the camera stands, scene px.
  cameraPos: vec4f,
};
`

/** The frame bind group of a draw that samples `view` through `sampler`, built again only when either or the renderer's frame buffer changes. */
export function frameBindGroups(renderer: GpuRenderer): (view: GPUTextureView, sampler: GPUSampler) => GPUBindGroup {
  let group: GPUBindGroup | null = null
  let key: readonly [GPUTextureView, GPUSampler, GPUBuffer] | null = null
  return (view, sampler) => {
    const buffer = renderer.frameUniformBuffer
    if (group && key?.[0] === view && key[1] === sampler && key[2] === buffer) return group
    key = [view, sampler, buffer]
    group = renderer.device.createBindGroup({
      layout: renderer.surfaceBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer, size: FRAME_UNIFORM_BYTES } },
        { binding: 1, resource: sampler },
        { binding: 2, resource: view },
      ],
    })
    return group
  }
}
