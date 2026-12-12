import { expect, it } from 'vitest'
import { crossingAtRest } from '@munari/core'
import { asGpu } from './gpuTestDoubles'
import { createSurfaceGpuState } from './surfaceResources'
import { needsSurfaceWorkClaim } from './surfaceSlots'

it('claims no frames for a shadow that never readies once its Surface has landed in gl', () => {
  const state = createSurfaceGpuState()
  state.shadow = asGpu<NonNullable<typeof state.shadow>>({ isReady: () => false })
  const landed = { ...crossingAtRest(), phase: 'gl' as const, ramp: 1 }
  expect(needsSurfaceWorkClaim(landed, state, true, false, false)).toBe(false)
})
