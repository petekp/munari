// Ready Surface slots — updates after the lazy renderer has attached.

import { crossingDraws, crossingRequest, type CrossingState, type DomTextureSource } from '@munari/core'
import type { GpuEngine } from './gpuEngine'
import type { GpuHost, HostInternal } from './host'
import { createManifestDriver } from './manifest'
import type { FinishModule, ShadowModule, SurfaceProps } from './surfaceDom'
import type { PlaneGeometryParameters, SurfaceGpuState } from './surfaceResources'
import type { GpuMaterialFactory, GpuRenderer } from './webgpu'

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

export function observesKeyLight<T>(
  state: SurfaceGpuState<T>,
  props: MaterialInputs<T> & Pick<SurfaceProps<T>, 'shadow' | 'onFrame'>,
): boolean {
  if (props.onFrame || props.finish || props.shadow || props.materialFactory || props.materialProp || state.shadow) return true
  const presented = state.uploadedMaterial?.shown.kind ?? 'unlit'
  return presented !== 'unlit' || state.materialSlot?.shown.kind !== 'unlit'
}

interface SurfaceSlotStart<TUniforms> extends SlotEnvironment<TUniforms> {
  readonly props: SlotInputs<TUniforms>
  readonly inScene: boolean
  readonly source: DomTextureSource | null
  readonly crossing: { current: CrossingState }
  readonly captureRead: { current: number }
  readonly syncDomHold: () => void
  readonly reconcileWork: () => void
  readonly materialChanged: () => void
}

function resolveFactory<T>(state: SurfaceGpuState<T>, { materialFactory, materialProp }: MaterialInputs<T>): GpuMaterialFactory | undefined {
  if (materialFactory || !materialProp) return materialFactory
  if (state.manifestCache?.material !== materialProp) {
    state.manifestCache = { material: materialProp, factory: createManifestDriver(materialProp).factory }
  }
  return state.manifestCache.factory
}

function prepareSurfaceSlots<T>(start: SurfaceSlotStart<T>, renderer: GpuRenderer): void {
  const { engine, host, state, props, reconcileWork } = start
  const { size, segments, bleed } = props
  const geometry: PlaneGeometryParameters = [size[0], size[1], segments[0], segments[1], bleed[0], bleed[1]]
  const changed = () => {
    host.invalidate()
    reconcileWork()
  }
  state.tex = engine.createGpuSurfaceTexture(renderer)
  state.geo = engine.createPlaneGeometry(renderer.device, ...geometry)
  state.geometryParameters = geometry
  if (!state.materialSlot) updateSurfaceMaterial(start, props, start.materialChanged)
  if (!state.shadow && props.shadow && props.shadowMod) {
    state.shadow = props.shadowMod.createGpuSurfaceShadow(renderer, props.shadow, changed)
    void state.shadow.ready.then(changed, changed)
  }
  state.shadow?.prewarmDeformed(state.materialSlot?.material ?? null, state.geo)
  state.upload.lastPaint = -1
}

export function startSurfaceSlots<TUniforms>(params: SurfaceSlotStart<TUniforms>): void {
  const { host, state, inScene, source, crossing, captureRead, syncDomHold, reconcileWork } = params
  if (!host.renderer) return
  if (!state.tex) prepareSurfaceSlots(params, host.renderer)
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
  props: MaterialInputs<TUniforms>,
  materialChanged: () => void,
): void {
  const renderer = host.renderer
  if (!renderer) return
  const changed = () => {
    state.shadow?.prewarmDeformed(state.materialSlot?.material ?? null, state.geo)
    host.invalidate()
    materialChanged()
  }
  engine.selectSurfaceMaterial({
    renderer, owner: state, finish: props.finish, finishMod: props.finishMod,
    factory: resolveFactory(state, props), manifestFormat: props.materialProp?.sampleViewFormat,
    uniforms: props.uniforms, invalidate: changed,
  })
  changed()
}

export function updateSurfaceShadow<TUniforms>(
  { host, state }: Pick<SlotEnvironment<TUniforms>, 'host' | 'state'>,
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
  if (!shadow || !shadowMod) {
    state.shadow?.dispose()
    state.shadow = null
    changed()
  } else if (state.shadow) {
    state.shadow.updateOptions(shadow)
    changed()
  } else {
    state.shadow = shadowMod.createGpuSurfaceShadow(renderer, shadow, changed)
    void state.shadow.ready.then(changed, changed)
  }
  state.shadow?.prewarmDeformed(state.materialSlot?.material ?? null, state.geo)
  reconcileWork()
}

export function updateSurfaceGeometry<TUniforms>(
  { engine, host, state }: SlotEnvironment<TUniforms>,
  next: PlaneGeometryParameters,
): void {
  const renderer = host.renderer
  const previous = state.geo
  if (!renderer || !previous) return
  if (state.geometryParameters?.every((value, i) => value === next[i])) return
  state.geo = engine.createPlaneGeometry(renderer.device, ...next)
  state.geometryParameters = next
  previous.dispose()
  host.invalidate()
}

export function clearSurfaceGpuSlots<TUniforms>(state: SurfaceGpuState<TUniforms>, internal?: HostInternal): void {
  const { materialSlot, uploadedMaterial, geo, tex, shadow } = state
  state.materialSlot = null
  state.uploadedMaterial = null
  state.bodyCapture = null
  state.geo = null
  state.geometryParameters = null
  state.tex = null
  state.shadow = null
  state.upload.lastPaint = -1

  const runDispose = () => {
    shadow?.dispose()
    materialSlot?.release()
    uploadedMaterial?.release()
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
  finishUnavailable: boolean,
): boolean {
  if (!crossingDraws(crossing.phase).gl) return false
  const { materialSlot, shadow, upload, bodyCapture } = state
  if (crossing.phase === 'lifting') {
    const failed = finishUnavailable || materialSlot?.rejected === true
    return !failed || Boolean(materialSlot?.material.isReady())
  }
  if (crossing.phase === 'landing' || crossing.ramp < 1) return true
  const material = materialSlot?.material
  const compiling = material && (!material.isReady() || material.isPending?.())
  return Boolean(bodyCapture?.nativeFrame || upload.extraUploads > 0 || compiling || (hasShadow && !shadow?.isReady()))
}
