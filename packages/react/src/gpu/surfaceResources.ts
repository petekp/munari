// Surface resources — renderer slots, demand claims, and deferred disposal.

import {
  EMPTY_CHROME,
  type SurfaceChrome,
} from '@munari/core'
import type { ActiveMaterialSlot } from './gpuEngine'
import type { GpuSurfaceShadowHandle } from './surfaceShadow'
import type { GeoMeta, ManifestDriverCache } from './surfaceTick'
import type { GpuGeometry, GpuMaterial, GpuSurfaceTexture } from './webgpu'
import type { VideoPreparation } from './surfaceVideoSnapshot'

export interface SurfaceGpuState<TUniforms> {
  tex: GpuSurfaceTexture | null
  geo: GpuGeometry | null
  geoMeta: GeoMeta | null
  mat: GpuMaterial | null
  activeMat: ActiveMaterialSlot | null
  shadow: GpuSurfaceShadowHandle | null
  manifestCache: ManifestDriverCache<TUniforms> | null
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
    geoMeta: null,
    mat: null,
    activeMat: null,
    shadow: null,
    manifestCache: null,
    upload: { lastPaint: -1, extraUploads: 0, chrome: EMPTY_CHROME },
  }
}
