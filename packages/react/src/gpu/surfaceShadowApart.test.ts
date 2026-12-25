// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { createShadowApart } from './surfaceShadowApart'
import type { ShadowApartTerms } from './surfaceShadowTerms'

afterEach(() => {
  for (const key of ['layoutSubtree', 'onpaint', 'requestPaint']) Reflect.deleteProperty(HTMLCanvasElement.prototype, key)
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

it('queues no buffer write for terms that did not change', async () => {
  vi.stubGlobal('CanvasRenderingContext2D', class Supported { drawElementImage() {} })
  Object.assign(HTMLCanvasElement.prototype, { layoutSubtree: false, onpaint: null, requestPaint() {} })
  const view = asGpu<GPUTextureView>({})
  const terms: ShadowApartTerms = { weight: 0.5, twinShare: [1, 1], twinOrigin: [0, 0], shadowed: view, unshadowed: view, sampler: asGpu<GPUSampler>({}) }
  const { renderer } = stubRenderer()
  const apart = createShadowApart(renderer, () => {}, () => null)
  await vi.waitFor(() => {
    if (!apart.material(terms)) throw new Error('The apart shadow material has not built')
  })
  const writes = vi.spyOn(renderer.device.queue, 'writeBuffer')
  apart.material(terms)
  expect(writes).not.toHaveBeenCalled()
  apart.material({ ...terms, twinOrigin: [0, 0.5] })
  expect(writes).toHaveBeenCalledTimes(1)
  apart.dispose()
})
