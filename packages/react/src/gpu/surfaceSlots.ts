// Ready Surface slots — updates after the lazy renderer has attached.

import { crossingDraws, crossingRequest, type CrossingState, type DomTextureSource } from '@munari/core'
import type { ActiveMaterialSlot, GpuEngine } from './gpuEngine'
import type { GpuHost, HostInternal } from './host'
import type { FinishModule, ShadowModule, SurfaceProps } from './surfaceDom'
import type { SurfaceGpuState } from './surfaceResources'
import type { GeoMeta } from './surfaceTick'
import type { GpuMaterial } from './webgpu'

export function observeMaterialReadiness(
  material: GpuMaterial,
  slot: ActiveMaterialSlot,
  onReady: () => void,
  onRejected?: () => void,
): void {
  void material.ready.then(onReady, () => {
    slot.rejectedMaterial = material
    onRejected?.()
  })
}

interface SlotEnvironment<TUniforms> {
  readonly engine: GpuEngine
  readonly host: GpuHost
  readonly state: SurfaceGpuState<TUniforms>
}

type MaterialInputs<TUniforms> = Pick<SurfaceProps<TUniforms>, 'finish' | 'materialFactory' | 'uniforms'> & {
  readonly materialProp: SurfaceProps<TUniforms>['material']
  readonly finishMod: FinishModule | null
}

type SlotInputs<TUniforms> = MaterialInputs<TUniforms> & Pick<SurfaceProps<TUniforms>, 'shadow'> & {
  readonly size: readonly [number, number]
  readonly segments: readonly [number, number]
  readonly bleed: readonly [number, number]
  readonly shadowMod: ShadowModule | null
}

interface SurfaceSlotStart<TUniforms> extends SlotEnvironment<TUniforms> {
  readonly props: SlotInputs<TUniforms>
  readonly inScene: boolean
  readonly source: DomTextureSource | null
  readonly crossing: { current: CrossingState }
  readonly captureRead: { current: number }
  readonly syncDomHold: () => void
  readonly reconcileWork: () => void
  readonly publishStatus: () => void
}

export function startSurfaceSlots<TUniforms>(params: SurfaceSlotStart<TUniforms>): void {
  const { engine, host, state, props, inScene, source, crossing, captureRead, syncDomHold, reconcileWork, publishStatus } = params
  const renderer = host.renderer
  if (!renderer) return
  const onReadyChange = () => { host.invalidate(); reconcileWork() }
  engine.populateSurfaceGpuSlots({
    state, renderer, engine, size: props.size, segments: props.segments, bleed: props.bleed,
    shadow: props.shadow, shadowMod: props.shadowMod, finish: props.finish,
    finishMod: props.finishMod, materialFactory: props.materialFactory, materialProp: props.materialProp,
    uniforms: props.uniforms, invalidate: host.invalidate,
    onReadyChange,
    onMaterialRejected: () => { onReadyChange(); publishStatus() },
  })
  const next = crossingRequest(crossing.current, inScene)
  if (next !== crossing.current) {
    crossing.current = next
    if (next.phase === 'lifting' && source) {
      captureRead.current = source.nextRead()
      source.repaint({ immediate: true })
    }
    syncDomHold()
    reconcileWork()
  }
  host.invalidate()
}

export function updateSurfaceMaterial<TUniforms>(
  { engine, host, state }: SlotEnvironment<TUniforms>,
  { finish, finishMod, materialProp, materialFactory, uniforms }: MaterialInputs<TUniforms>,
  reconcileWork: () => void,
  publishStatus: () => void,
): void {
  const renderer = host.renderer
  if (!renderer) return
  const cache = { current: state.manifestCache }
  const effectiveFactory = engine.resolveSurfaceFactory(engine, materialFactory, materialProp, cache)
  state.manifestCache = cache.current
  const next = engine.syncSurfaceMaterialSlot({
    renderer, curMat: state.mat, active: state.activeMat, finish, finishMod,
    effectiveFactory, uniforms, invalidate: host.invalidate, onMaterialRejected: publishStatus,
  })
  state.mat = next.mat
  state.activeMat = next.active
  if (state.shadow && state.mat) {
    state.shadow.prewarmDeformed(state.mat, state.geo)
    void state.mat.ready.then(() => {
      state.shadow?.prewarmDeformed(state.mat, state.geo)
      reconcileWork()
    }, reconcileWork)
  }
  reconcileWork()
}

export function updateSurfaceShadow<TUniforms>(
  { engine, host, state }: SlotEnvironment<TUniforms>,
  shadow: SurfaceProps['shadow'],
  shadowMod: ShadowModule | null,
  reconcileWork: () => void,
): void {
  const renderer = host.renderer
  if (!renderer) return
  const changed = () => {
    host.invalidate()
    reconcileWork()
  }
  state.shadow = engine.syncSurfaceShadowHandle(state.shadow, renderer, shadow, shadowMod, changed)
  state.shadow?.prewarmDeformed(state.mat, state.geo)
  reconcileWork()
}

export function updateSurfaceGeometry<TUniforms>(
  { engine, host, state }: SlotEnvironment<TUniforms>,
  next: GeoMeta,
): void {
  const renderer = host.renderer
  if (!renderer) return
  const geo = { current: state.geo }
  const meta = { current: state.geoMeta }
  if (!engine.syncSurfaceGeometrySize(engine, renderer, geo, meta, next)) return
  state.geo = geo.current
  state.geoMeta = meta.current
  host.invalidate()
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
export function needsSurfaceWorkClaim<TUniforms>(
  crossing: CrossingState,
  state: SurfaceGpuState<TUniforms>,
  hasShadow: boolean,
): boolean {
  const drawsGl = crossingDraws(crossing.phase).gl
  const moving = crossing.phase === 'lifting' || crossing.phase === 'landing' || (crossing.phase === 'gl' && crossing.ramp < 1)
  const { mat, shadow, upload } = state
  const busy = drawsGl && Boolean(mat && (!mat.isReady() || mat.isPending?.()))
  const shadowPending = drawsGl && hasShadow && !shadow?.isReady()
  return moving || (drawsGl && upload.extraUploads > 0) || busy || shadowPending
}
