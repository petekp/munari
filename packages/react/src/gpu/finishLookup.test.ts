import { expect, it, vi } from 'vitest'
import { FINISH_KIND_READS_BACKDROP } from './finishKind'
import { createGpuFinishMaterial } from './finishLookup'
import { finishLayeredManifest } from './finishes/finishLayered.gen'
import { finishOpaqueManifest } from './finishes/finishOpaque.gen'
import { finishTransmissiveManifest } from './finishes/finishTransmissive.gen'
import { lazyModule } from '@munari/core'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import type { GpuRenderer } from './webgpu'

function heldFinishBuilds() {
  const { renderer } = stubRenderer()
  const frees: number[] = []
  const builds: { complete(): void; fail(): void }[] = []
  const device = asGpu<GPUDevice>({
    ...renderer.device,
    createBuffer() {
      const id = frees.push(0) - 1
      return asGpu<GPUBuffer>({ destroy() { frees[id] = (frees[id] ?? 0) + 1 } })
    },
  })
  const gated: GpuRenderer = {
    ...renderer, device,
    getOrCreatePipelines: () => new Promise((resolve, reject) => {
      const label = String(builds.length)
      builds.push({
        complete: () => resolve({ color: asGpu<GPURenderPipeline>({ label }), warm: asGpu<GPURenderPipeline>({ label }) }),
        fail: () => reject(new Error('pipeline failed')),
      })
    }),
  }
  async function build(index: number) {
    return vi.waitFor(() => {
      const request = builds[index]
      if (!request) throw new Error('Missing requested finish pipeline')
      return request
    })
  }
  return { renderer: gated, build, frees }
}

it.each(['complete', 'fail'] as const)('ignores the first build of the same finish variant when it ends in %s', async end => {
  const { renderer, build, frees } = heldFinishBuilds()
  const front = { side: 'front', color: null } as const
  const pageLook = { image: 'linear-gradient(#fff, #000)', shadow: 'none' }
  const double = { side: 'double', color: '#804030', pageLook } as const
  const handle = createGpuFinishMaterial(renderer, front, false)
  const first = await build(0)
  first.complete()
  await handle.ready
  const displayed = handle.pipelineFor(true)
  handle.updateFinish(double)
  const cancelled = await build(1)
  handle.updateFinish(front)
  handle.updateFinish(double)
  const latest = await build(2)
  cancelled[end]()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(handle.isPending?.()).toBe(true)
  expect(handle.pipelineFor(true)).toBe(displayed)
  expect(handle.body).toEqual({ color: null, look: null })
  expect(frees).toEqual([0, 1, 0])
  latest.complete()
  await vi.waitFor(() => expect(handle.pipelineFor(true)?.label).toBe('2'))
  expect(handle.body).toEqual({ color: '#804030', look: pageLook })
  handle.dispose()
  expect(frees).toEqual([1, 1, 1])
})

it('draws the finish it has while a pipeline for the canvas\'s new panel builds, and keeps edits made meanwhile when the panel goes', async () => {
  const { renderer, build } = heldFinishBuilds()
  const handle = createGpuFinishMaterial(renderer, { color: '#800000' }, false)
  const first = await build(0)
  first.complete()
  await handle.ready
  handle.setPanel(true)
  await build(1)
  expect(handle.isPending?.()).toBe(true)
  expect(handle.pipelineFor(true)?.label).toBe('0')
  handle.updateFinish({ color: '#008000' })
  handle.setPanel(false)
  expect(handle.isPending?.()).toBe(false)
  expect(handle.pipelineFor(true)?.label).toBe('0')
  expect(handle.body.color).toBe('#008000')
  handle.setPanel(true)
  const lit = await build(2)
  lit.complete()
  await vi.waitFor(() => expect(handle.pipelineFor(true)?.label).toBe('2'))
  handle.dispose()
})

it('fulfills first readiness when the selected finish draws, even if its first request is still pending', async () => {
  const { renderer, build, frees } = heldFinishBuilds()
  const handle = createGpuFinishMaterial(renderer, { side: 'front' }, false)
  const obsolete = await build(0)
  handle.updateFinish({ side: 'double' })
  const latest = await build(1)
  latest.complete()
  await handle.ready
  expect(handle.pipelineFor(true)?.label).toBe('1')
  obsolete.fail()
  handle.updateFinish({ side: 'front' })
  const last = await build(2)
  handle.dispose()
  last.complete()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(handle.pipelineFor(true)).toBeNull()
  expect(handle.isReady()).toBe(false)
  expect(frees).toEqual([1, 1, 1])
})

it('hides its own far side behind its near side only while its body fills the card', async () => {
  const { renderer } = stubRenderer()
  const written: (boolean | undefined)[] = []
  Object.assign(renderer.device, {
    createRenderPipelineAsync: async ({ depthStencil, fragment }: GPURenderPipelineDescriptor) => {
      const [target] = [...(fragment?.targets ?? [])]
      if (target?.writeMask !== 0) written.push(depthStencil?.depthWriteEnabled)
      return asGpu<GPURenderPipeline>({})
    },
  })
  const handle = createGpuFinishMaterial(renderer, { color: '#804030' }, false)
  await handle.ready
  handle.updateFinish({ color: null })
  await vi.waitFor(() => expect(written).toEqual([true, false]))
  handle.dispose()
})

it('names the backdrop pass each manifest kind draws in', () => {
  expect(FINISH_KIND_READS_BACKDROP).toEqual({
    opaque: Boolean(finishOpaqueManifest.needsBackdrop),
    layered: Boolean(finishLayeredManifest.needsBackdrop),
    transmissive: Boolean(finishTransmissiveManifest.needsBackdrop),
  })
})

it('ranks a glass finish in the backdrop pass while its first pipeline builds', async () => {
  const { renderer, build } = heldFinishBuilds()
  const opaque = { color: '#800000', roughness: 0.3 }
  const glass = { ...opaque, transmission: { amount: 1, thickness: 12, dispersion: 0 } }
  const handle = createGpuFinishMaterial(renderer, glass, false)
  const glassBuild = await build(0)
  expect(handle.pipelineFor(true)).toBeNull()
  expect(handle.needsBackdrop).toBe(true)
  handle.updateFinish(opaque)
  expect(handle.needsBackdrop).toBe(false)
  const opaqueBuild = await build(1)
  glassBuild.complete()
  opaqueBuild.complete()
  await handle.ready
  handle.updateFinish(glass)
  expect(handle.needsBackdrop).toBe(false)
  handle.dispose()
})

it('is unavailable while its shader cannot load, and draws once a retry loads it', async () => {
  vi.stubGlobal('reportError', vi.fn())
  const opaque = lazyModule(vi.fn(async () => finishOpaqueManifest).mockRejectedValueOnce(new Error('chunk fetch failed')), 'test')
  const layered = lazyModule(async () => finishLayeredManifest, 'test')
  const transmissive = lazyModule(async () => finishTransmissiveManifest, 'test')
  const { renderer, build } = heldFinishBuilds()
  const changed = vi.fn()
  const handle = createGpuFinishMaterial(renderer, { color: '#800000' }, false, changed, { opaque, layered, transmissive })
  await vi.waitFor(() => expect(handle.unavailable()).toBe(true))
  expect(changed).toHaveBeenCalledTimes(1)
  expect(handle.isPending?.()).toBe(false)
  const retried = await vi.waitFor(() => build(0), { timeout: 4000 })
  expect(handle.unavailable()).toBe(false)
  retried.complete()
  await handle.ready
  expect(handle.isReady()).toBe(true)
  handle.dispose()
  vi.unstubAllGlobals()
})
