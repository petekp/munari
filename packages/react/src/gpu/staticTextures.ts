// Lazy static-texture upload and `@group(1)` layout builder for Manifest v2
// materials, imported dynamically so pages without static LUTs ship zero bytes.
//
// The law: static textures cache per GPUDevice keyed by `cacheKey|filter|addressMode`,
// and cleanup hooks onto `renderer.onDispose` so device loss frees GPU textures cleanly.
// The download and the upload are separate steps, so a failed download can be
// tried again and an upload the GPU refuses is reported as one.
//
// Ownership: `@petepetrash/munari/gpu`.

import type { ManifestStaticTexture } from './manifest'
import { retireGpuResource } from './gpuRetire'
import type { GpuRenderer, StaticTexturePayload, StaticTextureResource } from './webgpu'
import { GPU_SHADER_STAGE_FRAGMENT, GPU_SHADER_STAGE_VERTEX, GPU_TEXTURE_USAGE_COPY_DST, GPU_TEXTURE_USAGE_TEXTURE_BINDING } from './gpuConstants'

interface DeviceStaticCache {
  readonly layouts: Map<string, GPUBindGroupLayout>
  /** Each texture's downloaded data, as the function that uploads it once. */
  readonly textures: Map<string, Promise<() => StaticTextureResource>>
  readonly owned: GPUTexture[]
}

const deviceCaches = new WeakMap<GPUDevice, DeviceStaticCache>()

function getDeviceCache(renderer: GpuRenderer): DeviceStaticCache {
  let cache = deviceCaches.get(renderer.device)
  if (!cache) {
    cache = { layouts: new Map(), textures: new Map(), owned: [] }
    const target = cache
    renderer.onDispose(() => {
      for (const tex of target.owned) retireGpuResource(renderer.device, tex)
      target.owned.length = 0
      target.textures.clear()
      target.layouts.clear()
      deviceCaches.delete(renderer.device)
    })
    deviceCaches.set(renderer.device, cache)
  }
  return cache
}

function getOrCreateLayout(
  renderer: GpuRenderer,
  cache: DeviceStaticCache,
  customBuffer: GPUBuffer | null,
  specs: readonly ManifestStaticTexture[],
): GPUBindGroupLayout {
  const layoutKey = `${Boolean(customBuffer)}|${specs.map((s) => `${s.textureBinding}:${s.samplerBinding ?? ''}`).join(',')}`
  let layout = cache.layouts.get(layoutKey)
  if (!layout) {
    const entries: GPUBindGroupLayoutEntry[] = []
    if (customBuffer) {
      entries.push({ binding: 0, visibility: GPU_SHADER_STAGE_VERTEX | GPU_SHADER_STAGE_FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: false } })
    }
    for (const st of specs) {
      if (st.samplerBinding !== undefined) {
        entries.push({ binding: st.samplerBinding, visibility: GPU_SHADER_STAGE_VERTEX | GPU_SHADER_STAGE_FRAGMENT, sampler: { type: 'filtering' } })
      }
      entries.push({
        binding: st.textureBinding,
        visibility: GPU_SHADER_STAGE_VERTEX | GPU_SHADER_STAGE_FRAGMENT,
        texture: { sampleType: 'float', viewDimension: '2d' },
      })
    }
    layout = renderer.device.createBindGroupLayout({ entries })
    cache.layouts.set(layoutKey, layout)
  }
  return layout
}

function uploadStaticTexture(
  renderer: GpuRenderer, cache: DeviceStaticCache, spec: ManifestStaticTexture, payload: StaticTexturePayload,
): StaticTextureResource {
  const filter = spec.filter ?? 'linear'
  const addressMode = spec.addressMode ?? 'clamp-to-edge'
  const texture = renderer.device.createTexture({
    size: [payload.width, payload.height],
    format: payload.format,
    usage: GPU_TEXTURE_USAGE_TEXTURE_BINDING | GPU_TEXTURE_USAGE_COPY_DST,
  })
  renderer.device.queue.writeTexture(
    { texture },
    payload.data,
    { bytesPerRow: payload.bytesPerRow, rowsPerImage: payload.height },
    [payload.width, payload.height],
  )
  cache.owned.push(texture)
  const sampler = renderer.device.createSampler({
    magFilter: filter,
    minFilter: filter,
    addressModeU: addressMode,
    addressModeV: addressMode,
  })
  return { texture, view: texture.createView(), sampler }
}

function loadStaticTexture(
  renderer: GpuRenderer,
  cache: DeviceStaticCache,
  spec: ManifestStaticTexture,
): Promise<() => StaticTextureResource> {
  const fullKey = `${spec.cacheKey}|${spec.filter ?? 'linear'}|${spec.addressMode ?? 'clamp-to-edge'}`
  let entry = cache.textures.get(fullKey)
  if (!entry) {
    entry = Promise.resolve()
      .then(spec.load)
      .then((payload) => {
        let held: StaticTexturePayload | StaticTextureResource = payload
        return () => {
          if ('data' in held) held = uploadStaticTexture(renderer, cache, spec, held)
          return held
        }
      })
      .catch((err) => {
        cache.textures.delete(fullKey)
        throw err
      })
    cache.textures.set(fullKey, entry)
  }
  return entry
}

/** Downloads a manifest's static textures, and returns the function that uploads them and builds the `@group(1)` layout and bind group. */
export async function loadStaticGroup1(
  renderer: GpuRenderer,
  customBuffer: GPUBuffer | null,
  specs: readonly ManifestStaticTexture[],
): Promise<() => { readonly layout: GPUBindGroupLayout; readonly bindGroup: GPUBindGroup }> {
  const cache = getDeviceCache(renderer)
  const loaded = await Promise.all(specs.map(async (spec) => ({ spec, upload: await loadStaticTexture(renderer, cache, spec) })))
  return () => {
    const layout = getOrCreateLayout(renderer, cache, customBuffer, specs)
    const entries: GPUBindGroupEntry[] = []
    if (customBuffer) entries.push({ binding: 0, resource: { buffer: customBuffer } })
    for (const { spec, upload } of loaded) {
      const { sampler, view } = upload()
      if (spec.samplerBinding !== undefined) entries.push({ binding: spec.samplerBinding, resource: sampler })
      entries.push({ binding: spec.textureBinding, resource: view })
    }
    return { layout, bindGroup: renderer.device.createBindGroup({ layout, entries }) }
  }
}
