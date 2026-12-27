import { expect, it, vi } from 'vitest'
import { stubRenderer } from './gpuTestDoubles'
import { loadLtcTable } from './ltc'
import { createManifestMaterial, unlitSurfaceManifest, type MaterialManifest } from './manifest'

it('waits for a static texture whose download fails, and rejects one the GPU refuses', async () => {
  vi.stubGlobal('reportError', vi.fn())
  const { renderer } = stubRenderer()
  const load = vi.fn(() => loadLtcTable(1)).mockRejectedValueOnce(new Error('offline'))
  const textured = (cacheKey: string, loadTexture: typeof load): MaterialManifest => ({
    ...unlitSurfaceManifest,
    version: 2,
    name: cacheKey,
    staticTextures: [{ name: 'table', cacheKey, textureBinding: 2, load: loadTexture }],
  })
  const retried = createManifestMaterial(renderer, textured('retried', load))
  await vi.waitFor(() => expect(retried.unavailable?.()).toBe(true))
  expect(retried.isReady()).toBe(false)
  await vi.waitFor(() => expect(retried.isReady()).toBe(true), { timeout: 4000 })
  expect(retried.unavailable?.()).toBe(false)

  vi.spyOn(renderer.device, 'createTexture').mockImplementation(() => { throw new Error('out of memory') })
  const refused = createManifestMaterial(renderer, textured('refused', vi.fn(() => loadLtcTable(1))))
  await expect(refused.ready).rejects.toThrow('out of memory')
  expect(refused.unavailable?.()).toBe(false)
  renderer.dispose()
  vi.unstubAllGlobals()
})
