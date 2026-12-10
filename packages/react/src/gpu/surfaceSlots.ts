// Ready Surface slots — updates after the lazy renderer has attached.

import { chromeEquals, crossingDraws, crossingRequest, EMPTY_CHROME, measureSurfaceChrome, warnOutlineOutside, type CrossingState, type SurfaceChrome } from '@munari/core'
import type { GpuEngine } from './gpuEngine'
import type { GpuHost, HostInternal } from './host'
import { createManifestDriver, usesUnlitSurfaceShader } from './manifest'
import type { SurfaceProps } from './surfaceDom'
import type { FinishModule, ShadowModule } from './surfaceModuleLoaders'
import type { PlaneGeometryParameters, SurfaceGpuState } from './surfaceResources'
import { reshapePlane } from './surfacePlane'
import type { SurfaceRuntime } from './surfaceRuntime'
import { materialFailed } from './surfaceStatus'
import { CURRENT_CAPTURE_WAIT_MS } from './surfaceTick'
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

export function observesKeyLight<T>(
  state: SurfaceGpuState<T>,
  props: MaterialInputs<T> & Pick<SurfaceProps<T>, 'shadow' | 'onFrame'>,
): boolean {
  if (props.onFrame || props.finish || props.shadow || props.materialFactory || props.materialProp || state.shadow) return true
  const presented = state.uploadedMaterial?.shown.kind ?? 'unlit'
  return presented !== 'unlit' || state.materialSlot?.shown.kind !== 'unlit'
}

interface SurfaceSlotStart<TUniforms> {
  readonly engine: GpuEngine
  readonly host: GpuHost
  readonly surface: SurfaceRuntime<TUniforms>
}

function resolveFactory<T>(state: SurfaceGpuState<T>, { materialFactory, materialProp }: MaterialInputs<T>): GpuMaterialFactory | undefined {
  if (materialFactory || !materialProp) return materialFactory
  if (state.manifestCache?.material !== materialProp) {
    state.manifestCache = { material: materialProp, factory: createManifestDriver(materialProp).factory }
  }
  return state.manifestCache.factory
}

function prepareSurfaceSlots<T>(start: SurfaceSlotStart<T>, renderer: GpuRenderer): void {
  const { engine, host, surface } = start
  const { gpu: state, props } = surface
  const geometry = surfacePlane(surface)
  const changed = () => {
    host.invalidate()
    surface.reconcileWorkClaim()
  }
  state.tex = engine.createGpuSurfaceTexture(renderer)
  state.geo = engine.createPlaneGeometry(renderer.device, ...geometry)
  state.geometryParameters = geometry
  reshapePlane(state.geo, props.size, state.planeShape)
  const selectsMaterial = !state.materialSlot && props.drawInScene
  if (selectsMaterial) updateSurfaceMaterial({ engine, host, state }, props, surface.materialChanged)
  if (!state.shadow && props.shadow && props.shadowMod && props.drawInScene) {
    state.shadow = props.shadowMod.createGpuSurfaceShadow(renderer, props.shadow, changed)
    void state.shadow.ready.then(changed, changed)
  }
  state.shadow?.prewarmDeformed(state.materialSlot?.material ?? null, state.geo)
  state.upload.lastPaint = -1
  if (!selectsMaterial) syncSurfacePad(surface)
}

/**
 * Pads the capture for the root's outer ink while the Surface's own draws
 * show the pad, in the scene, where the capture carries any rounded corners
 * (decisions.md #97). The default plane draws it; beside any other material
 * that names its vertex stage, the pad draw does. A draw that samples a lent
 * texture (`textureRef`) reads uv 0..1 as the whole store, so a Surface that
 * lends one keeps its store to the box.
 */
export function syncSurfacePad<T>(surface: SurfaceRuntime<T>, chrome?: SurfaceChrome): void {
  const { source, props, gpu } = surface
  if (!source) return
  const material = gpu.materialSlot?.material
  const unlit = material !== undefined && usesUnlitSurfaceShader(material)
  const drawsUnder = !unlit && material?.vertexStage !== undefined && material.vertexStage() !== null
  const inScene = props.drawInScene && !props.lendsTexture && (unlit || drawsUnder)
  const measured = inScene ? chrome ?? measureSurfaceChrome(props.liveRoot ?? source.element) : EMPTY_CHROME
  const outset = cutsCorners(measured) ? 0 : measured.outset
  const padDraw = syncPadDraw(surface, drawsUnder && outset > 0)
  const drawn = unlit || (material !== undefined && padDraw?.drawsUnder(material) !== false)
  const pad = drawn ? outset : 0
  warnOutlineUndrawn(surface, pad)
  source.setPad(pad)
  updateSurfaceGeometry(surface)
  syncShadowApart(surface, measured, pad)
}

function warnOutlineUndrawn<T>(surface: SurfaceRuntime<T>, pad: number): void {
  if (process.env.NODE_ENV === 'production' || pad > 0) return
  const { props, source, gpu } = surface
  const drawn = gpu.materialSlot?.material !== undefined && props.drawInScene && !props.lendsTexture
  if (source && drawn) warnOutlineOutside(props.liveRoot ?? source.element)
}

function cutsCorners(chrome: SurfaceChrome): boolean {
  return !chrome.cornersCarried && chrome.radii.some((r) => r > 0)
}

/** A module only some Surfaces need, loaded on first use; null until it has loaded, then `onLoad` runs. */
function lazyModule<M>(load: () => Promise<M>, what: string): (onLoad: () => void) => M | null {
  let loaded: M | null = null
  let pending: Promise<void> | null = null
  return (onLoad) => {
    if (loaded) return loaded
    pending ??= load().then(
      (mod) => { loaded = mod },
      (error) => {
        pending = null
        if (process.env.NODE_ENV !== 'production') console.error(`[munari/gpu] failed to load the ${what} module.`, error)
      },
    )
    void pending.then(() => { if (loaded) onLoad() })
    return null
  }
}

const loadShadowApart = lazyModule(() => import('./surfaceShadowApart'), 'shadow capture')
const loadPadDraw = lazyModule(() => import('./surfacePadDraw'), 'pad draw')

/** Keeps the pad's own draw while the store pads under a material that draws the box alone. */
function syncPadDraw<T>(surface: SurfaceRuntime<T>, needed: boolean) {
  const { gpu, source, inputs: { host } } = surface
  const renderer = host.renderer
  if (!needed || !renderer) {
    gpu.padDraw?.dispose()
    gpu.padDraw = null
    return null
  }
  const resync = () => { if (surface.source === source) syncSurfacePad(surface) }
  const mod = loadPadDraw(resync)
  if (mod) gpu.padDraw ??= mod.createSurfacePad(renderer, () => { resync(); host.invalidate() })
  return gpu.padDraw
}

/**
 * Captures the root's CSS shadow apart from its outline while the plane draws
 * the pad and `shadow` sets `fadeCssShadow`, so the shadow in the store can
 * fade as the card rises (decisions.md #103).
 */
function syncShadowApart<T>(surface: SurfaceRuntime<T>, chrome: SurfaceChrome, pad: number): void {
  const { gpu, props, source, inputs: { host } } = surface
  const renderer = host.renderer
  const shadowOptions = props.shadow === true || props.shadow === false ? undefined : props.shadow
  const fades = shadowOptions?.fadeCssShadow === true
  if (!fades || pad === 0 || chrome.shadow.length === 0 || !renderer) {
    gpu.shadowApart?.dispose()
    gpu.shadowApart = null
    return
  }
  const mod = loadShadowApart(() => { if (surface.source === source) syncSurfacePad(surface) })
  if (!mod) return
  gpu.shadowApart ??= mod.createShadowApart(renderer, () => host.invalidate(), () => surface.props.dockEl)
  gpu.shadowApart.sync(chrome, pad)
}

/**
 * Whether a new paint waits for the twins: while a lifted card fades its CSS
 * shadow, a paint of other chrome shows only with twins painted for it
 * (decisions.md #103). Restyles the twins to that chrome.
 */
export function holdsPaintForTwins<T>(surface: SurfaceRuntime<T>): boolean {
  const { gpu, source, props } = surface
  const apart = gpu.shadowApart
  if (!apart?.fading || !source?.painted() || source.paintCount() === gpu.upload.lastPaint) return false
  const chrome = measureSurfaceChrome(props.liveRoot ?? source.element)
  if (chromeEquals(chrome, gpu.upload.chrome)) return false
  syncSurfacePad(surface, chrome)
  return gpu.shadowApart?.paintedFor(chrome, props.size, source.scale()) === false
}

/**
 * The plane a Surface draws: its box, with an apron as wide as its `bleed`
 * or its capture's pad, whichever is wider. `deform` places the apron's
 * points with the rest, so a bent plane bends its pad (decisions.md #97).
 */
function surfacePlane<T>(surface: SurfaceRuntime<T>): PlaneGeometryParameters {
  const { size, segments, bleed } = surface.props
  const { source } = surface
  const [boxX, boxY] = source?.boxStore() ?? [1, 1]
  const padX = source ? (size[0] * (source.canvas.width / boxX - 1)) / 2 : 0
  const padY = source ? (size[1] * (source.canvas.height / boxY - 1)) / 2 : 0
  return [size[0], size[1], segments[0], segments[1], Math.max(bleed[0], padX), Math.max(bleed[1], padY)]
}

export function startSurfaceSlots<TUniforms>(params: SurfaceSlotStart<TUniforms>): void {
  const { host, surface } = params
  if (!host.renderer) return
  if (!surface.gpu.tex) prepareSurfaceSlots(params, host.renderer)
  const next = crossingRequest(surface.crossing, surface.inScene)
  const crossed = next !== surface.crossing
  if (crossed) {
    surface.crossing = next
    const { source } = surface
    if (next.phase === 'lifting' && source) {
      surface.askRead = source.nextRead()
      surface.gpu.samplesPending = null
      source.repaint({ immediate: true })
    }
  }
  // A Surface whose canvasId changes keeps its crossing while its resources
  // move hosts, and only a hold sync starts its placement watch on the new one.
  if (crossed || !surface.pageHeld) surface.syncDomHold()
  if (crossed) surface.reconcileWorkClaim()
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

export function updateSurfaceGeometry<TUniforms>(surface: SurfaceRuntime<TUniforms>): void {
  const { engine, gpu: state, inputs: { host } } = surface
  const renderer = host.renderer
  const previous = state.geo
  if (!engine || !renderer || !previous) return
  const next = surfacePlane(surface)
  if (state.geometryParameters?.every((value, i) => value === next[i])) return
  state.geo = engine.createPlaneGeometry(renderer.device, ...next)
  state.geometryParameters = next
  reshapePlane(state.geo, surface.props.size, state.planeShape)
  state.shadow?.prewarmDeformed(state.materialSlot?.material ?? null, state.geo)
  previous.dispose()
  host.invalidate()
}

export function clearSurfaceGpuSlots<TUniforms>(state: SurfaceGpuState<TUniforms>, internal?: HostInternal): void {
  const { materialSlot, uploadedMaterial, geo, tex, shadow, shadowApart, padDraw } = state
  state.materialSlot = null
  state.uploadedMaterial = null
  state.bodyCapture = null
  state.geo = null
  state.geometryParameters = null
  state.tex = null
  state.shadow = null
  state.shadowApart = null
  state.padDraw = null
  state.upload.lastPaint = -1

  const runDispose = () => {
    shadow?.dispose()
    shadowApart?.dispose()
    padDraw?.dispose()
    materialSlot?.release()
    uploadedMaterial?.release()
    geo?.dispose()
    tex?.dispose()
  }
  if (internal) internal.deferDispose(runDispose)
  else runDispose()
}

// A Surface drawn nowhere is proven by the draws that sample it. It claims frames for its first upload and the
// current-capture wait (decisions.md #65); after that it lifts on the frames those draws ask for.
function liftNeedsWork<TUniforms>(
  crossing: CrossingState, state: SurfaceGpuState<TUniforms>, drawsInScene: boolean, finishUnavailable: boolean,
): boolean {
  if (!drawsInScene) return !state.tex?.uploaded() || crossing.heldMs < CURRENT_CAPTURE_WAIT_MS
  return !materialFailed(state.materialSlot, finishUnavailable)
}

/** Whether a WebGPU Surface still needs a demand-loop work claim on its host. */
export function needsSurfaceWorkClaim<TUniforms>(
  crossing: CrossingState,
  state: SurfaceGpuState<TUniforms>,
  drawsInScene: boolean,
  hasShadow: boolean,
  finishUnavailable: boolean,
): boolean {
  if (!crossingDraws(crossing.phase).gl) return false
  if (crossing.phase === 'lifting') return liftNeedsWork(crossing, state, drawsInScene, finishUnavailable)
  const { materialSlot, shadow, upload, bodyCapture } = state
  if (crossing.phase === 'landing' || crossing.ramp < 1) return true
  const material = materialSlot?.material
  const compiling = material && (!material.isReady() || material.isPending?.())
  return Boolean(bodyCapture?.nativeFrame || upload.extraUploads > 0 || compiling || (hasShadow && !shadow?.isReady()))
}
