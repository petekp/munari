// Surface texture views — dual-format alias views and pending-mip tracking.
//
// The law: a mipmapped surface texture shows its level-0 view while its mip
// chain is queued or compiling, so draws never sample uninitialized lower
// mips. Content versions bump on every allocation and in-place `syncUpload`
// so backdrop caches never key on texture/view identity alone.
//
// Ownership: `gpuGeometry.ts` creates and versions these views;
// `webgpuMipmaps.ts` flips pending state without pulling mipmap WGSL into
// callers that only need `createGpuSurfaceTexture`.

export interface SurfaceTextureViews {
  readonly texture: GPUTexture
  readonly srgb: GPUTextureView
  readonly raw: GPUTextureView
  readonly mip0Srgb: GPUTextureView
  readonly mip0Raw: GPUTextureView
}

const pendingMipTextures = new WeakSet<GPUTexture>()

/** Marks whether a texture's mip chain is waiting for generation (shows mip 0 until ready). */
export function setTextureMipsPending(texture: GPUTexture, pending: boolean): void {
  if (pending) pendingMipTextures.add(texture)
  else pendingMipTextures.delete(texture)
}

export function isTextureMipsPending(texture: GPUTexture): boolean {
  return pendingMipTextures.has(texture)
}

/** Creates full-chain and mip-0 alias views so pending mipmaps sample level 0 cleanly. */
export function createSurfaceTextureViews(texture: GPUTexture, mipCount: number): SurfaceTextureViews {
  const srgb = texture.createView({ format: 'rgba8unorm-srgb' })
  const raw = texture.createView({ format: 'rgba8unorm' })
  return {
    texture,
    srgb,
    raw,
    mip0Srgb: mipCount > 1 ? texture.createView({ format: 'rgba8unorm-srgb', baseMipLevel: 0, mipLevelCount: 1 }) : srgb,
    mip0Raw: mipCount > 1 ? texture.createView({ format: 'rgba8unorm', baseMipLevel: 0, mipLevelCount: 1 }) : raw,
  }
}

export function pickSurfaceTextureView(
  views: SurfaceTextureViews | null,
  format: 'rgba8unorm-srgb' | 'rgba8unorm',
): GPUTextureView | null {
  if (!views) return null
  const pending = pendingMipTextures.has(views.texture)
  if (format === 'rgba8unorm') return pending ? views.mip0Raw : views.raw
  return pending ? views.mip0Srgb : views.srgb
}
