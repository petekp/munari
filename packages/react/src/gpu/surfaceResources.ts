// Surface resources — renderer slots, demand claims, and deferred disposal.

import {
  EMPTY_CHROME,
  crossingDraws,
  type CrossingState,
  type SurfaceChrome,
} from '@munari/core'
import type { ActiveMaterialSlot } from './gpuEngine'
import type { HostInternal } from './host'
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
}

export function createSurfaceHoldState(): SurfaceHoldState {
  return { captureSnapshot: null, heldMotion: [], video: null }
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

export function clearSurfaceGpuSlots<TUniforms>(state: SurfaceGpuState<TUniforms>, internal?: HostInternal): void {
  const { mat, geo, tex, shadow } = state
  state.mat = null
  state.activeMat = null
  state.geo = null
  state.geoMeta = null
  state.tex = null
  state.shadow = null
  state.upload.lastPaint = -1

  const runDispose = () => {
    shadow?.dispose()
    mat?.dispose()
    geo?.dispose()
    tex?.dispose()
  }
  if (internal) internal.deferDispose(runDispose)
  else runDispose()
}

/** Whether a WebGPU Surface still needs a demand-loop work claim on its host. */
export function needsSurfaceWorkClaim(
  crossing: CrossingState,
  extraUploads: number,
  mat: GpuMaterial | null,
  hasShadow = false,
  shadowReady = true,
): boolean {
  const drawsGl = crossingDraws(crossing.phase).gl
  const moving = crossing.phase === 'lifting' || crossing.phase === 'landing' || (crossing.phase === 'gl' && crossing.ramp < 1)
  const busy = drawsGl && Boolean(mat && (!mat.isReady() || mat.isPending?.()))
  const shadowPending = drawsGl && hasShadow && !shadowReady
  return moving || (drawsGl && extraUploads > 0) || busy || shadowPending
}
