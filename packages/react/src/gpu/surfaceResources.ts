// Surface resources — renderer slots, demand claims, and deferred disposal.

import {
  EMPTY_CHROME,
  type SurfaceChrome,
} from '@munari/core'
import type { MaterialManifest } from './manifest'
import type { GpuSurfaceShadowHandle } from './surfaceShadow'
import type { ShadowApart } from './surfaceShadowApart'
import type { SurfacePad } from './surfacePadDraw'
import type { DeformedPoint, GpuGeometry, GpuMaterialFactory, GpuSurfaceTexture } from './webgpu'
import type { SurfaceMaterialPresentation, SurfaceMaterialSlot } from './surfaceMaterialSlot'
import type { VideoPreparation } from './surfaceVideoSnapshot'
import type { SurfaceSegmentAxis } from './surfacePlane'

export type PlaneGeometryParameters = readonly [
  width: number, height: number, columns: SurfaceSegmentAxis, rows: SurfaceSegmentAxis, apronX: number, apronY: number,
]

export interface SurfaceGpuState<TUniforms> {
  tex: GpuSurfaceTexture | null
  geo: GpuGeometry | null
  geometryParameters: PlaneGeometryParameters | null
  /** The last `deform` placement, placed again on a rebuilt plane so it does not draw flat. */
  deformedBy: ((x: number, y: number, index: number) => DeformedPoint) | null
  materialSlot: SurfaceMaterialSlot | null
  uploadedMaterial: SurfaceMaterialPresentation | null
  bodyCapture: { read: number; nativeFrame?: 'scheduled' | 'ready' } | null
  /** Whether this lift's last draw bound a placeholder for a texture it samples; null before its first draw. */
  samplesPending: boolean | null
  shadow: GpuSurfaceShadowHandle | null
  /** The root's CSS shadow captured apart from its outline (`fadeCssShadow`, decisions.md #103). */
  shadowApart: ShadowApart | null
  /** The draw that shows the pad under a material that draws the box alone (decisions.md #97). */
  padDraw: SurfacePad | null
  manifestCache: { material: MaterialManifest<TUniforms>; factory: GpuMaterialFactory } | null
  /** The read time of the upload this lift's last scene draw sampled; null before its first draw (decisions.md #66). */
  shownReadAt: number | null
  readonly upload: { lastPaint: number; extraUploads: number; chrome: SurfaceChrome }
}

export interface SurfaceHoldState {
  captureSnapshot: HTMLElement | null
  heldMotion: Animation[]
  video: VideoPreparation | null
  videoLoadFailed: boolean
}

export function createSurfaceHoldState(): SurfaceHoldState {
  return { captureSnapshot: null, heldMotion: [], video: null, videoLoadFailed: false }
}

export function createSurfaceGpuState<TUniforms>(): SurfaceGpuState<TUniforms> {
  return {
    tex: null,
    geo: null,
    geometryParameters: null,
    deformedBy: null,
    materialSlot: null,
    uploadedMaterial: null,
    bodyCapture: null,
    samplesPending: null,
    shadow: null,
    shadowApart: null,
    padDraw: null,
    manifestCache: null,
    shownReadAt: null,
    upload: { lastPaint: -1, extraUploads: 0, chrome: EMPTY_CHROME },
  }
}
