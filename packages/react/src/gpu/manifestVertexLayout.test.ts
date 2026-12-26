import { describe, expect, it } from 'vitest'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { createManifestMaterial, unlitSurfaceManifest, type MaterialManifest } from './manifest'

const withAttributes = (name: string, attributes: MaterialManifest['attributes']): MaterialManifest => ({ ...unlitSurfaceManifest, name, attributes })

describe('MaterialManifest vertex attributes', () => {
  it.each([
    ['two attributes at one location', withAttributes('shared-location', [
      ...unlitSurfaceManifest.attributes,
      { name: 'aSlope', location: 2, format: 'float32', stride: 4 },
      { name: 'aLens', location: 2, format: 'float32x2', stride: 8 },
    ]), /two attributes share location 2/],
    ['uv declared in a format the plane does not hold', withAttributes('wide-uv', [
      { name: 'position', location: 0, format: 'float32x3', stride: 12 },
      { name: 'uv', location: 1, format: 'float32x3', stride: 12 },
    ]), /location 1 is the plane's uv/],
    ['a negative location', withAttributes('negative-location', [
      ...unlitSurfaceManifest.attributes,
      { name: 'aSlope', location: -1, format: 'float32', stride: 4 },
    ]), /location -1/],
    ['a location that is not a whole number', withAttributes('fractional-location', [
      ...unlitSurfaceManifest.attributes,
      { name: 'aSlope', location: 2.5, format: 'float32', stride: 4 },
    ]), /location 2\.5/],
    ['position declared in a format the plane does not hold', withAttributes('flat-position', [
      { name: 'position', location: 0, format: 'float32x2', stride: 8 },
      { name: 'uv', location: 1, format: 'float32x2', stride: 8 },
    ]), /location 0 is the plane's position/],
    ['uv declared with a stride the plane does not use', withAttributes('padded-uv', [
      { name: 'position', location: 0, format: 'float32x3', stride: 12 },
      { name: 'uv', location: 1, format: 'float32x2', stride: 12 },
    ]), /location 1 is the plane's uv/],
    ["the plane's directions declared in a format the plane does not fill", withAttributes('narrow-normal', [
      ...unlitSurfaceManifest.attributes,
      { name: 'normal', location: 15, format: 'float32x3', stride: 12, source: 'plane' },
    ]), /attribute "normal" holds the plane's directions/],
  ])('rejects a material whose manifest has %s, before compiling anything', async (_, manifest, message) => {
    const { renderer } = stubRenderer()
    let pipelinesBuilt = 0
    Object.assign(renderer.device, {
      createRenderPipelineAsync: async () => {
        pipelinesBuilt++
        return asGpu<GPURenderPipeline>({})
      },
    })
    const material = createManifestMaterial(renderer, manifest)
    await expect(material.ready).rejects.toThrow(message)
    expect(material.isReady()).toBe(false)
    expect(pipelinesBuilt).toBe(0)
  })
})
