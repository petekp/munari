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

interface ViewVersionRecord {
  value: number
}

export interface SurfaceTextureViews {
  readonly texture: GPUTexture
  readonly srgb: GPUTextureView
  readonly raw: GPUTextureView
  readonly mip0Srgb: GPUTextureView
  readonly mip0Raw: GPUTextureView
  readonly version: ViewVersionRecord
}

const pendingMipTextures = new WeakSet<GPUTexture>()
const viewVersionRecords = new WeakMap<GPUTextureView, ViewVersionRecord>()
let nextViewContentVersion = 1

/** Bumps the content version shared by all alias views of `views` after allocation or in-place upload. */
export function bumpSurfaceTextureViewVersions(views: SurfaceTextureViews | null): void {
  if (!views) return
  views.version.value = nextViewContentVersion++
}

/** Monotonic content version for a surface texture view, or undefined for untracked external views. */
export function textureContentVersion(view: GPUTextureView): number | undefined {
  return viewVersionRecords.get(view)?.value
}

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
  const mip0Srgb = mipCount > 1 ? texture.createView({ format: 'rgba8unorm-srgb', baseMipLevel: 0, mipLevelCount: 1 }) : srgb
  const mip0Raw = mipCount > 1 ? texture.createView({ format: 'rgba8unorm', baseMipLevel: 0, mipLevelCount: 1 }) : raw
  const version: ViewVersionRecord = { value: nextViewContentVersion++ }
  viewVersionRecords.set(srgb, version)
  viewVersionRecords.set(raw, version)
  if (mipCount > 1) {
    viewVersionRecords.set(mip0Srgb, version)
    viewVersionRecords.set(mip0Raw, version)
  }
  return { texture, srgb, raw, mip0Srgb, mip0Raw, version }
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
