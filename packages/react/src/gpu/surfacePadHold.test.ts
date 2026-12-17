import { EMPTY_CHROME, type DomTextureSource } from '@munari/core'
import { expect, it } from 'vitest'
import { asGpu } from './gpuTestDoubles'
import { landPadShrink, repad } from './surfacePadHold'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'

function paddedSurface() {
  const store = { pad: 0, reads: 0, uploadedRead: -1, repaints: 0 }
  const source = asGpu<DomTextureSource>({
    nextRead: () => store.reads + 1,
    setPad: (pad: number) => {
      store.pad = pad
      return true
    },
    repaint: () => { store.repaints += 1 },
    painted: () => true,
  })
  const surface = asGpu<SurfaceRuntime<unknown>>({
    props: asGpu<SurfaceRuntime<unknown>['props']>({ drawInScene: true }),
    gpu: asGpu<SurfaceRuntime<unknown>['gpu']>({
      tex: asGpu<NonNullable<SurfaceRuntime<unknown>['gpu']['tex']>>({ uploaded: () => store.uploadedRead >= 0, uploadedRead: () => store.uploadedRead }),
      padShrink: null,
      padCapture: null,
      upload: asGpu<SurfaceRuntime<unknown>['gpu']['upload']>({ extraUploads: 0 }),
    }),
  })
  return { store, source, surface }
}

it('keeps a shrinking pad until a paint read after the shrink has uploaded', () => {
  const { store, source, surface } = paddedSurface()
  repad(surface, source, 120, EMPTY_CHROME)
  surface.gpu.padCapture = null
  store.reads = 3
  store.uploadedRead = 3
  const repaints = store.repaints

  repad(surface, source, 8, EMPTY_CHROME)
  landPadShrink(surface, source)
  expect(store.pad).toBe(120)
  expect(store.repaints).toBe(repaints + 1)

  store.uploadedRead = 4
  landPadShrink(surface, source)
  expect(store.pad).toBe(8)
})
