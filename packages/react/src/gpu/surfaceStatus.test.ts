import { afterEach, expect, it } from 'vitest'
import { setCaptureEngine, type CaptureEngine } from '@munari/core'
import { resolveGpuSurfaceStatus, type SurfaceStatusObservation } from './surfaceStatus'

const snapdom: CaptureEngine = {
  name: 'snapdom',
  native: false,
  honorsSurfaceLive: false,
  available: () => true,
  createSource: () => {
    throw new Error('status never builds a source')
  },
  refusal: 'unreachable',
}

afterEach(() => setCaptureEngine(null))

const observed = (overrides: Partial<SurfaceStatusObservation>): SurfaceStatusObservation => ({
  requested: true,
  presentation: null,
  sceneReady: false,
  isTransitioning: false,
  refusal: null,
  residency: 'preparing',
  renderer: 'ready',
  materialFailed: false,
  copyBehind: false,
  ...overrides,
})

it('reports a Surface held on the page for liveFallback over its content refusal, as root does', () => {
  setCaptureEngine(snapdom)
  expect(resolveGpuSurfaceStatus(observed({ refusal: 'inline-event-handler', residency: 'live-fallback' })).reason).toBe('live-fallback')
  expect(resolveGpuSurfaceStatus(observed({ refusal: 'inline-event-handler' })).reason).toBe('inline-event-handler')
})
