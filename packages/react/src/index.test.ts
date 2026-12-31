// The two entry lists, pinned.
//
// The root is CURATED and `./advanced` is the deliberate second doorway
// (decisions.md #6). Neither of those is checkable by
// reading a module: a name reaches the root by someone adding a line, and
// the cost of the wrong line — a scene recipe published as library API, or
// an escape hatch a newcomer finds first — is paid by consumers who then
// depend on it. So the lists are written down, and adding a name is a
// deliberate edit here rather than a side effect of an export.
//
// Type-only exports are invisible at runtime and are not pinned here;
// `tests/surfaceTypes.tsx` is where the type surface is checked.
import { describe, expect, it } from 'vitest'
import * as core from '@munari/core'
import * as root from './index'
import * as advanced from './advanced'
import * as snapdomEntry from './snapdom'

const ROOT_ENTRY = [
  'useElementCapture', 'CaptureContent',
  'Surface',
  'createPageTarget',
  'usePageTarget',
  'useSurfaceBeforeRender', 'useSurfaceDevicePixelRatio', 'useSurfaceCaptureScale', 'SceneSurface', 'useSurfaceStatus', 'formatSurfaceStatusReason', 'useSurfaceBrowserRefusal', 'useSurfaceRefresh',
  'useSurfaceMotion', 'useFreezeSurface', 'useCaptureHandle',
  'useCaptureFrame', 'useCaptureStatus', 'useCaptureTransition',
  'Dial',
  'FocusGroup',
  'FocusScene',
  'SURFACE_ANCHOR_ATTRIBUTE',
  'SURFACE_FOCUS_ATTRIBUTE',
  'SurfaceCanvas',
  'getCanvasViewport',
  'cameraDistance',
  'carryToPlane',
  'planeScale',
  'planeToScreen',
  'screenToPlane',
  'texelDemand',
  'followPress',
  'useCanvasFrame',
  'Loading',
  'LoadingPending',
  'useLoadingWait',
  'useLoadingStatus',
  'createSurface',
  'createRestClock',
  'createSurfaceLight',
  'defineSurfaceEffect',
  'deformSurfaceGeometry',
  'edgeLight',
  'decodeSurfaceColor',
  'encodeSurfaceColor',
  'encodedOutput',
  'premultipliedOutput',
  'supportsCapture',
  'surfaceRadiusMask',
  'applyCornerMask',
  'ALPHA_DISCARD_FLOOR',
  'useFocusNavPolicy',
  'useFocusReframe',
  'useFocusScene',
  'useFocusSceneEvents',
  'useRestClock',
  'useCaptureSupport',
  'useSurfaceHandle',
  'useSurfaceAnchorBox',
  'useSurfaceAnchorSet',
  'useSurfaceChrome',
  'useSurfaceDriver',
  'useSurfaceNodes',
  'useSurfaceProgress',
  'useSurfaceSourceRoot',
  'useSurfaceTexture',
  'useSurfaceTextureOf',
]

// The third entry exists to carry ONE optional peer dependency, so its list
// is the shape of that promise: install the engine, read back which engine
// answered, nothing else. A name added here is a name every consumer of the
// second capture engine now has to install `@zumer/snapdom` to reach.
const SNAPDOM_ENTRY = ['enableSnapdomCapture', 'snapdomCaptureEngine']

// The kernel is re-exported WHOLE, so this list is core's own surface plus
// the React names the advanced entry adds.
const ADVANCED_ADDITIONS = [
  'inspectCapture',
  'useCaptureTransitionEffect',
  'createVisualCopy',
  'FrameSurface',
  'readSurfaceFrameState',
  'useCarriedMotion',
  'useFrameTexture',
  'surfaceManualPresenter',
  'useSurfaceOutput',
  'passMaterial',
  'useSurfaceFinishMaterial',
  'prebuildPipelines',
  'waitForDrawPipelines',
  'takeRendererFrames',
  'bakeEnvironment',
  'EnvironmentSourceError',
  'useBakedEnvironment',
]

describe('the published entries', () => {
  it('the root is exactly the curated list', () => {
    expect(Object.keys(root).sort()).toEqual([...ROOT_ENTRY].sort())
  })

  it('advanced adds exactly the escape hatches on top of the kernel', () => {
    expect(Object.keys(advanced).sort()).toEqual([...Object.keys(core), ...ADVANCED_ADDITIONS].sort())
  })

  it('the snapdom entry is exactly the engine and its installer', () => {
    expect(Object.keys(snapdomEntry).sort()).toEqual([...SNAPDOM_ENTRY].sort())
  })

})
