// Pins the curated export list for `@petepetrash/munari/gpu` so new exports enter
// intentionally rather than by accident (matches `index.test.ts`).
import { describe, expect, it } from 'vitest'
import * as gpu from './gpu'

const GPU_ENTRY = [
  'ElementSurface',
  'Surface',
  'SurfaceCanvas',
  'SurfaceReveal',
  'captureEngine',
  'createDynamicManifestDriver',
  'defineSurfaceEffect',
  'edgeLight',
  'pageShadow',
  'createGpuDataTexture',
  'createManifestDriver',
  'createPageTarget',
  'formatSurfaceStatusReason',
  'importExternalVideoTexture',
  'loadLtcTable',
  'matchDomPose',
  'unlitSurfaceManifest',
  'getGpuHostStats',
  'requestGpuFrame',
  'settleGpuFrames',
  'simulateGpuDeviceLoss',
  'stepGpuFrame',
  'supportsCapture',
  'useSurfaceBrowserRefusal',
  'useCaptureSupport',
  'useSurfaceDevicePixelRatio',
  'createSurfaceLight',
  'paintStats',
  'pixelGridSnap',
  'useGpuDomTexture',
  'usePageTarget',
  'cameraDistance',
  'carryToPlane',
  'followPress',
  'getCanvasViewport',
  'planeScale',
  'planeToScreen',
  'screenToPlane',
  'texelDemand',
  'createRestClock',
  'createVisualCopy',
  'useRestClock',
]

describe('@petepetrash/munari/gpu', () => {
  it('exports the exact curated WebGPU runtime surface', () => {
    expect(Object.keys(gpu).sort()).toEqual([...GPU_ENTRY].sort())
  })
})
