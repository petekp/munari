import { expect, it } from 'vitest'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import type { GpuMaterial, GpuMaterialFactory } from './gpuDrawTypes'
import { createSurfaceGpuState } from './surfaceResources'
import { isManifestMaterial } from './surfaceDom'
import { retainSurfaceView, selectSurfaceMaterial, type SurfaceMaterialSlot } from './surfaceMaterialSlot'

function controlledMaterial(label: string, initiallyReady = false) {
  let built = false
  let disposals = 0
  let written: number | undefined
  let settle: (failure?: Error) => void = () => { throw new Error('Missing material build') }
  const ready = new Promise<void>((resolve, reject) => {
    settle = failure => {
      if (failure) reject(failure)
      else { built = true; resolve() }
    }
  })
  if (initiallyReady) settle()
  const pipeline = asGpu<GPURenderPipeline>({ label })
  const material = {
    ready, isReady: () => built && disposals === 0,
    pipelineFor: () => built && disposals === 0 ? pipeline : null,
    ensureBindGroup: () => null, writeCustomUniforms() {}, updateFrameUniforms() {},
    setUniforms(value: number) { written = value },
    dispose() { disposals++ },
  } satisfies GpuMaterial & { setUniforms(value: number): void }
  return { material, factory: { create: () => material }, settle, disposals: () => disposals, written: () => written }
}

function surface() {
  const owner = createSurfaceGpuState<number>()
  const renderer = stubRenderer().renderer
  function select(factory: GpuMaterialFactory, uniforms?: number): SurfaceMaterialSlot {
    selectSurfaceMaterial({ owner, renderer, factory, finish: undefined, finishMod: null, hasPanel: false, uniforms, invalidate() {} })
    if (!owner.materialSlot) throw new Error('Missing material selection')
    return owner.materialSlot
  }
  return { owner, select }
}

it('keeps the displayed pipeline and its texture format until the replacement has the latest uniforms', async () => {
  const { select } = surface()
  const a = controlledMaterial('A', true)
  const b = controlledMaterial('B')
  select({ create: a.factory.create, sampleViewFormat: 'rgba8unorm-srgb' })
  const slot = select(b.factory, 1)
  const waiting = slot.material
  expect(slot.shown.format).toBe('rgba8unorm-srgb')
  expect(waiting.pipelineFor(true)?.label).toBe('A')
  expect(waiting.isPending?.()).toBe(true)
  select(b.factory, 7)
  expect(a.written()).toBe(7)
  b.settle()
  await waiting.ready
  expect(b.written()).toBe(7)
  expect(slot.material).toBe(b.material)
  expect(slot.shown.format).toBe('rgba8unorm')
  expect(waiting.pipelineFor(true)?.label).toBe('B')
  expect(waiting.isPending?.()).toBe(false)
  expect(a.disposals()).toBe(1)
  slot.release()
  expect(b.disposals()).toBe(1)
})

it.each(['resolve', 'reject'])('keeps a reselected material when the superseded build ends in %s', async outcome => {
  const { select } = surface()
  const a = controlledMaterial('A', true)
  const b = controlledMaterial('B')
  select(a.factory)
  const waiting = select(b.factory).material
  const selected = select({ create: () => a.material })
  b.settle(outcome === 'reject' ? new Error('obsolete') : undefined)
  await waiting.ready
  expect(selected.material.pipelineFor(true)?.label).toBe('A')
  expect([a.disposals(), b.disposals()]).toEqual([0, 1])
  selected.release()
  expect(a.disposals()).toBe(1)
})

it('adopts a pending handle returned by another factory before retiring the old request', async () => {
  const { select } = surface()
  const a = controlledMaterial('A', true)
  const b = controlledMaterial('B')
  select(a.factory)
  select(b.factory)
  const slot = select({ create: () => b.material }, 4)
  const waiting = slot.material
  b.settle()
  await waiting.ready
  expect(slot.material.pipelineFor(true)?.label).toBe('B')
  expect(b.written()).toBe(4)
  expect([a.disposals(), b.disposals()]).toEqual([1, 0])
  slot.release()
  expect(b.disposals()).toBe(1)
})

it('keeps the material paired with the uploaded capture when a ready replacement is superseded before its first draw', async () => {
  const { owner, select } = surface()
  const a = controlledMaterial('A', true)
  const b = controlledMaterial('B', true)
  const c = controlledMaterial('C')
  owner.uploadedMaterial = retainSurfaceView(select(a.factory).shown)
  select(b.factory)
  const slot = select(c.factory)
  const waiting = slot.material
  expect(waiting.pipelineFor(true)?.label).toBe('A')
  expect(b.disposals()).toBe(1)
  c.settle()
  await waiting.ready
  expect(slot.material.pipelineFor(true)?.label).toBe('C')
  owner.uploadedMaterial.release()
  slot.release()
  expect([a.disposals(), c.disposals()]).toEqual([1, 1])
})

it('keeps the latest selection when three builds complete in a different order', async () => {
  const { select } = surface()
  const a = controlledMaterial('A', true)
  const b = controlledMaterial('B')
  const c = controlledMaterial('C')
  select(a.factory)
  const obsolete = select(b.factory).material
  const selected = select(c.factory)
  const waiting = selected.material
  c.settle()
  await waiting.ready
  b.settle()
  await obsolete.ready
  expect(selected.material.pipelineFor(true)?.label).toBe('C')
  expect([a.disposals(), b.disposals(), c.disposals()]).toEqual([1, 1, 0])
  selected.release()
})

it.each(['compile', 'uniform upload'])('keeps the visible pipeline after a replacement fails during %s', async failure => {
  const { select } = surface()
  const a = controlledMaterial('A', true)
  const b = controlledMaterial('B')
  select(a.factory)
  const slot = select(b.factory)
  const waiting = slot.material
  if (failure === 'compile') b.settle(new Error('compile failed'))
  else {
    b.material.setUniforms = () => { throw new Error('upload failed') }
    if (!isManifestMaterial<number>(waiting)) throw new Error('Missing uniform writer')
    waiting.setUniforms(9)
    b.settle()
  }
  await waiting.ready
  expect(slot.material.pipelineFor(true)?.label).toBe('A')
  expect([a.disposals(), b.disposals()]).toEqual([0, 1])
  slot.release()
  expect(a.disposals()).toBe(1)
})

it('asks for no frames while a replacement waits for a failed download, and shows it once it arrives', async () => {
  const { select } = surface()
  const a = controlledMaterial('A', true)
  const b = controlledMaterial('B')
  let isOffline = true
  select(a.factory)
  const slot = select({ create: () => Object.assign(b.material, { unavailable: () => isOffline }) })
  const waiting = slot.material
  expect(waiting.pipelineFor(true)?.label).toBe('A')
  expect([waiting.isPending?.(), waiting.unavailable?.()]).toEqual([false, true])
  isOffline = false
  expect([waiting.isPending?.(), waiting.unavailable?.()]).toEqual([true, false])
  b.settle()
  await waiting.ready
  expect(slot.material.pipelineFor(true)?.label).toBe('B')
  slot.release()
})

it('releases a ready replacement and a material shared by Surfaces at their last use', () => {
  const first = surface()
  const second = surface()
  const a = controlledMaterial('A', true)
  const b = controlledMaterial('B', true)
  first.select(a.factory)
  const other = second.select(a.factory)
  const replacement = first.select(b.factory)
  expect(replacement.material.pipelineFor(true)?.label).toBe('B')
  expect(other.material.pipelineFor(true)?.label).toBe('A')
  other.release()
  replacement.release()
  expect([a.disposals(), b.disposals()]).toEqual([1, 1])
})

it('shares a pending presentation and lets its final owner cancel the build', async () => {
  const first = surface()
  const second = surface()
  const a = controlledMaterial('A', true)
  const b = controlledMaterial('B')
  first.select(a.factory)
  const swap = first.select(b.factory)
  const waiting = swap.material
  const borrowed = second.select({ create: () => waiting })
  swap.release()
  expect(borrowed.material.pipelineFor(true)?.label).toBe('A')
  borrowed.release()
  b.settle()
  await waiting.ready
  expect([a.disposals(), b.disposals()]).toEqual([1, 1])
  expect(waiting.pipelineFor(true)).toBeNull()
})

it('keeps the existing selection when a new factory or its first uniform upload throws', () => {
  const { select } = surface()
  const a = controlledMaterial('A', true)
  const b = controlledMaterial('B', true)
  const slot = select(a.factory)
  expect(() => select({ create() { throw new Error('unavailable') } })).toThrow('unavailable')
  b.material.setUniforms = () => { throw new Error('invalid uniforms') }
  expect(() => select(b.factory, 3)).toThrow('invalid uniforms')
  expect(slot.material.pipelineFor(true)?.label).toBe('A')
  expect([a.disposals(), b.disposals()]).toEqual([0, 1])
  slot.release()
})
