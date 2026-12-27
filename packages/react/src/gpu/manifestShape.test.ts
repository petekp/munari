import { expect, it } from 'vitest'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { createManifestMaterial, unlitSurfaceManifest, type MaterialManifest } from './manifest'

it.each([1, 2, undefined])('refuses a material compiled as manifest version %s, naming it and the command', async (version) => {
  const { renderer } = stubRenderer()
  const compiledEarlier = asGpu<MaterialManifest>(Object.assign({}, unlitSurfaceManifest, { name: 'my-foil', version }))
  const material = createManifestMaterial(renderer, compiledEarlier)
  await expect(material.ready).rejects.toThrow(/"my-foil".*munari compile/)
  expect(material.isReady()).toBe(false)
  renderer.dispose()
})
