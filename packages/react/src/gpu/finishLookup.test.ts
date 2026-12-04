import { expect, it, vi } from 'vitest'
import { createGpuFinishMaterial } from './finishLookup'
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
  const double = { side: 'double', color: '#804030' } as const
  const handle = createGpuFinishMaterial(renderer, front)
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
  expect(handle.bodyColor).toBeNull()
  expect(frees).toEqual([0, 1, 0])
  latest.complete()
  await vi.waitFor(() => expect(handle.pipelineFor(true)?.label).toBe('2'))
  expect(handle.bodyColor).toBe('#804030')
  handle.dispose()
  expect(frees).toEqual([1, 1, 1])
})

it('fulfills first readiness when the selected finish draws, even if its first request is still pending', async () => {
  const { renderer, build, frees } = heldFinishBuilds()
  const handle = createGpuFinishMaterial(renderer, { side: 'front' })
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
