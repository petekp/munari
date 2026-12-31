// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { crossingAtRest, EMPTY_CHROME } from '@munari/core'
import { asGpu, stubRenderer } from './gpuTestDoubles'
import { pageShadow } from './pageShadowEffect'
import type { EffectRuntime } from './surfaceEffect'
import { createSurfaceGpuState } from './surfaceResources'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'
import type { GpuMaterial } from './webgpu'
import type { SurfaceVertexStage } from './gpuDrawTypes'
import { needsSurfaceWorkClaim, syncSurfacePad } from './surfaceSlots'

it('claims no frames for a shadow that never readies once its Surface has landed in gl', () => {
  const state = createSurfaceGpuState()
  state.effects.set(pageShadow().kind, { options: {}, runtime: asGpu<EffectRuntime<unknown>>({ isSettled: () => false }) })
  const landed = { ...crossingAtRest(), phase: 'gl' as const, ramp: 1 }
  expect(needsSurfaceWorkClaim(landed, state, true, false, false, 0)).toBe(false)
})

it('redraws a Surface once when the pad draw loads, however often it asked while loading', async () => {
  const gpu = createSurfaceGpuState()
  const compiling = asGpu<SurfaceVertexStage>({ key: 'compiling', bindGroupLayouts: [], pipeline: () => new Promise(() => {}) })
  const material = asGpu<GpuMaterial>({ vertexStage: () => compiling })
  gpu.materialSlot = asGpu<NonNullable<typeof gpu.materialSlot>>({ material })
  const invalidate = vi.fn()
  const element = document.createElement('div')
  const source = asGpu<NonNullable<SurfaceRuntime<unknown>['source']>>({ element, nextRead: () => 0, setPad: () => false, painted: () => false })
  const surface = asGpu<SurfaceRuntime<unknown>>({
    source, gpu, mounted: true, crossing: crossingAtRest(),
    props: asGpu<SurfaceRuntime<unknown>['props']>({ drawInScene: true, size: [200, 120], effects: [] }),
    inputs: asGpu<SurfaceRuntime<unknown>['inputs']>({ host: asGpu<SurfaceRuntime<unknown>['inputs']['host']>({ renderer: stubRenderer().renderer, invalidate }) }),
  })
  const chrome = { ...EMPTY_CHROME, outset: 6 }
  for (let frame = 0; frame < 5; frame++) syncSurfacePad(surface, chrome)
  await vi.waitFor(() => expect(invalidate).toHaveBeenCalled())
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(invalidate).toHaveBeenCalledTimes(1)
})
