// Ready Surface slots — updates after the lazy renderer has attached.

import { captureWaitOver, crossingDraws, crossingRequest, EMPTY_CHROME, lazyModule, measureSurfaceChrome, warnOutlineOutside, type CrossingState, type DomTextureSource, type SurfaceChrome } from '@munari/core'
import type { GpuEngine } from './gpuEngine'
import { freeAfterFrame, type GpuHost, type HostInternal } from './host'
import { createManifestDriver, usesUnlitSurfaceShader } from './manifest'
import { panelOf } from './gpuGeometry'
import type { SurfaceProps } from './surfaceDom'
import type { FinishModule, ShadowModule } from './surfaceModuleLoaders'
import type { PlaneGeometryParameters, SurfaceGpuState } from './surfaceResources'
import { timeMeshWork } from './meshWork'
import { reshapePlane } from './surfacePlane'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'
import { materialRefusal } from './surfaceStatus'
import type { SurfaceMaterialPresentation } from './surfaceMaterialSlot'
import type { GpuGeometry, GpuMaterial, GpuMaterialFactory, GpuRenderer, GpuSurfaceTexture } from './webgpu'
import { syncEdgeLight } from './surfaceEdgeLight'
import type { SurfacePad } from './surfacePadDraw'
import { repad } from './surfacePadHold'

interface SlotEnvironment<TUniforms> {
  readonly engine: GpuEngine
  readonly host: GpuHost
  readonly state: SurfaceGpuState<TUniforms>
}

type MaterialInputs<TUniforms> = Pick<SurfaceProps<TUniforms>, 'finish' | 'materialFactory' | 'uniforms'> & {
  readonly materialProp: SurfaceProps<TUniforms>['material']
  readonly finishMod: FinishModule | null
}

// A key light move changes only the frame's key light, so it redraws a Surface
// only when a draw of it reads that light: a finish, an edge light, a shadow, or
// a custom material whose shader reads it. `onFrame` is not handed the light. A material
// still selecting draws with the light of its first frame.
export function observesKeyLight<T>(
  state: SurfaceGpuState<T>,
  props: Pick<SurfaceProps<T>, 'finish' | 'edgeLight' | 'shadow' | 'drawInScene'>,
): boolean {
  if (!props.drawInScene) return false
  if (props.finish || props.edgeLight || props.shadow || state.shadow) return true
  return presentationReadsKeyLight(state.uploadedMaterial) || presentationReadsKeyLight(state.materialSlot)
}

function presentationReadsKeyLight(presentation: SurfaceMaterialPresentation | null | undefined): boolean {
  const shown = presentation?.shown
  if (!shown) return false
  return shown.kind === 'finish' || (shown.kind === 'custom' && shown.material.readsKeyLight !== false)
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
  state.geo = buildPlane(engine, renderer, surface, geometry)
  state.geometryParameters = geometry
  const selectsMaterial = !state.materialSlot && props.drawInScene
  if (selectsMaterial) updateSurfaceMaterial({ engine, host, state }, props, surface.materialChanged)
  if (!state.shadow && props.shadow && props.shadowMod && props.drawInScene) {
    state.shadow = props.shadowMod.createGpuSurfaceShadow(renderer, props.shadow, changed)
    void state.shadow.ready.then(changed, changed)
  }
  state.shadow?.prewarmDeformed(state.materialSlot?.material ?? null, state.geo)
  state.upload.lastPaint = -1
  if (!selectsMaterial) syncSurfacePad(surface)
  syncSurfaceEdgeLight(surface)
}

/**
 * Pads the capture for the root's outer ink while the Surface's own draws
 * show the pad, in the scene, where the capture carries any rounded corners
 * (decisions.md #97). The default plane draws it; beside any other material
 * that names its vertex stage, the pad draw does.
 */
export function syncSurfacePad<T>(surface: SurfaceRuntime<T>, chrome?: SurfaceChrome): boolean {
  const { source, props, gpu } = surface
  if (!source) return false
  const material = gpu.materialSlot?.material
  const unlit = material !== undefined && usesUnlitSurfaceShader(material)
  const drawsUnder = !unlit && material?.vertexStage !== undefined && material.vertexStage() !== null
  const inScene = props.drawInScene && (unlit || drawsUnder)
  const measured = inScene ? chrome ?? heldChrome(surface, source) : EMPTY_CHROME
  const outset = padOutset(measured)
  const padNeeded = drawsUnder && outset > 0
  const padDraw = syncPadDraw(surface, padNeeded)
  const drawn = unlit || (material !== undefined && padDrawsUnder(padDraw, material, padNeeded))
  const pad = drawn ? outset : 0
  warnOutlineUndrawn(surface, pad)
  repad(surface, source, pad, measured)
  updateSurfaceGeometry(surface)
  return syncShadowApart(surface, measured, pad)
}

/**
 * The chrome the pad follows when no paint names one: during a pad hold the
 * chrome the hold awaits, since the paint after it measures the chrome again.
 */
function heldChrome<T>(surface: SurfaceRuntime<T>, source: DomTextureSource): SurfaceChrome {
  return surface.gpu.padCapture?.chrome ?? measureSurfaceChrome(surface.props.chromeEl ?? source.element, surface.gpu.upload.chrome)
}

function warnOutlineUndrawn<T>(surface: SurfaceRuntime<T>, pad: number): void {
  if (process.env.NODE_ENV === 'production' || pad > 0) return
  const { props, source, gpu } = surface
  const drawn = gpu.materialSlot?.material !== undefined && props.drawInScene
  if (source && drawn) warnOutlineOutside(props.chromeEl ?? source.element)
}

/** How far the pad reaches around a card with this chrome, in CSS px: 0 where the capture lacks its rounded corners. */
export function padOutset(chrome: SurfaceChrome): number {
  const cutsCorners = !chrome.cornersCarried && chrome.radii.some((r) => r > 0)
  return cutsCorners ? 0 : chrome.outset
}

export const loadShadowApart = lazyModule(() => import('./surfaceShadowApart'), 'the shadow capture code could not load, so a Surface draws its shadow with its content.')
export const loadPadDraw = lazyModule(() => import('./surfacePadDraw'), 'the pad draw code could not load, so a material that draws the box alone leaves out the shadow and outline around it.')

// lazyModule runs each distinct wake once per load, so a Surface passes the same
// wake on every call: a closure made per call resynced and redrew it once for
// every frame it asked while the module loaded.
const moduleWakes = new WeakMap<object, () => void>()
function moduleWake<T>(surface: SurfaceRuntime<T>): () => void {
  let wake = moduleWakes.get(surface)
  if (!wake) {
    wake = () => {
      if (!surface.mounted) return
      syncSurfacePad(surface)
      syncSurfaceEdgeLight(surface)
      surface.inputs.host.invalidate()
    }
    moduleWakes.set(surface, wake)
  }
  return wake
}

/** Keeps the draws that light the card's outline while the Surface has an `edgeLight`. */
export function syncSurfaceEdgeLight<T>(surface: SurfaceRuntime<T>): void {
  syncEdgeLight(surface, moduleWake(surface))
}

/** Whether the pad draws under `material`: true while its module or pipelines load, false once either cannot. */
function padDrawsUnder(padDraw: SurfacePad | null, material: GpuMaterial, needed: boolean): boolean {
  if (!padDraw) return !(needed && loadPadDraw.failed())
  return padDraw.drawsUnder(material) !== false
}

/** Keeps the pad's own draw while the store pads under a material that draws the box alone. */
function syncPadDraw<T>(surface: SurfaceRuntime<T>, needed: boolean) {
  const { gpu, inputs: { host } } = surface
  const renderer = host.renderer
  if (!needed || !renderer) {
    // The paint the scene keeps through a pad change may need this draw.
    if (!gpu.padCapture) {
      freeAfterFrame(host, gpu.padDraw)
      gpu.padDraw = null
    }
    return null
  }
  const wake = moduleWake(surface)
  const mod = loadPadDraw(wake)
  if (mod) gpu.padDraw ??= mod.createSurfacePad(renderer, wake)
  return gpu.padDraw
}

/**
 * Captures the root's CSS shadow apart from its outline while the plane draws
 * the pad and `shadow` sets `fadeCssShadow`, so the shadow in the store can
 * fade as the card rises (decisions.md #103). Returns whether the chrome needs
 * the twins, true while their module loads.
 */
function syncShadowApart<T>(surface: SurfaceRuntime<T>, chrome: SurfaceChrome, pad: number): boolean {
  const { gpu, props, inputs: { host } } = surface
  const renderer = host.renderer
  const shadowOptions = props.shadow === true || props.shadow === false ? undefined : props.shadow
  const fades = shadowOptions?.fadeCssShadow === true
  if (!fades || pad === 0 || chrome.shadow.length === 0 || !renderer) {
    // The paint the scene keeps through a pad change may need these twins.
    if (!gpu.padCapture) {
      freeAfterFrame(host, gpu.shadowApart)
      gpu.shadowApart = null
    }
    return false
  }
  const mod = loadShadowApart(moduleWake(surface))
  if (!mod) return true
  gpu.shadowApart ??= mod.createShadowApart(renderer, () => host.invalidate(), () => surface.props.dockEl)
  gpu.shadowApart.sync(chrome, pad)
  return true
}

/**
 * Repads the store for a new paint's chrome, and returns whether that paint
 * waits: for a paint captured at the new pad (decisions.md #97), or, while a
 * lifted card fades its CSS shadow, for twins painted for that chrome, also
 * when it brings the card's first CSS shadow and the twins have yet to load
 * (decisions.md #103).
 */
export function holdsPaintForChrome<T>(surface: SurfaceRuntime<T>, chrome: SurfaceChrome): boolean {
  const needsTwins = syncSurfacePad(surface, chrome)
  return surface.gpu.padCapture !== null || (needsTwins && twinsUnready(surface, chrome))
}

/**
 * Whether a lifted card fading its CSS shadow still waits for twins painted
 * for `chrome` (decisions.md #103). Twins that cannot load, build or capture
 * end the wait, and the plane draws the store, CSS shadow included.
 */
export function twinsUnready<T>(surface: SurfaceRuntime<T>, chrome: SurfaceChrome): boolean {
  const { gpu, source, props } = surface
  if (!gpu.cssShadowFading || !source || chrome.shadow.length === 0) return false
  const apart = gpu.shadowApart
  if (!apart) return !loadShadowApart.failed()
  return !apart.failed() && !apart.readyFor(chrome, props.size, source.scale())
}

/**
 * The plane a Surface draws: its box, with an apron as wide as its `bleed`
 * or the pad of the paint its texture holds, whichever is wider, so the
 * plane changes with the paint it draws. `deform` places the apron's
 * points with the rest, so a bent plane bends its pad (decisions.md #97).
 */
function surfacePlane<T>(surface: SurfaceRuntime<T>): PlaneGeometryParameters {
  const { size, segments, bleed } = surface.props
  const [padX, padY] = uploadedPad(surface.gpu.tex, size)
  return [size[0], size[1], segments[0], segments[1], Math.max(bleed[0], padX), Math.max(bleed[1], padY)]
}

/** Builds a plane in the shape the scene last gave the Surface. */
function buildPlane<T>(engine: GpuEngine, renderer: GpuRenderer, surface: SurfaceRuntime<T>, parameters: PlaneGeometryParameters): GpuGeometry {
  return timeMeshWork(() => {
    const geometry = engine.createPlaneGeometry(renderer.device, ...parameters)
    reshapePlane(geometry, surface.props.size, surface.gpu.planeShape)
    return geometry
  })
}

/** The CSS px of pad around the box in the paint `tex` holds; none before its first upload. */
function uploadedPad(tex: GpuSurfaceTexture | null, size: readonly [number, number]): readonly [number, number] {
  if (!tex?.uploaded()) return [0, 0]
  const [shareX, shareY] = tex.share(size)
  const [originX, originY] = tex.origin()
  return [(size[0] * originX) / shareX, (size[1] * originY) / shareY]
}

export function startSurfaceSlots<TUniforms>(params: SurfaceSlotStart<TUniforms>): void {
  const { host, surface } = params
  if (!host.renderer) return
  if (!surface.gpu.tex) prepareSurfaceSlots(params, host.renderer)
  const next = crossingRequest(surface.crossing, surface.headedToScene())
  if (next !== surface.crossing) surface.enterCrossing(next)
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
    hasPanel: panelOf(host.lighting) !== undefined, factory: resolveFactory(state, props), manifestFormat: props.materialProp?.sampleViewFormat,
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
    freeAfterFrame(host, state.shadow)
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
  state.geo = buildPlane(engine, renderer, surface, next)
  state.geometryParameters = next
  state.shadow?.prewarmDeformed(state.materialSlot?.material ?? null, state.geo)
  freeAfterFrame(host, previous)
  host.invalidate()
}

// A Surface drawn nowhere holds no material, as when it starts, so drawing it again warms up the material that will
// draw it: a material kept from before would stand in for one whose texture has nothing to show (decisions.md #95).
export function releaseSurfaceMaterial<TUniforms>(state: SurfaceGpuState<TUniforms>, internal?: HostInternal): void {
  const { materialSlot, uploadedMaterial } = state
  state.bodyCapture = null
  state.attributesMissing = null
  if (!materialSlot && !uploadedMaterial) return
  state.materialSlot = null
  state.uploadedMaterial = null
  const release = () => {
    materialSlot?.release()
    uploadedMaterial?.release()
  }
  if (internal) internal.deferDispose(release)
  else release()
}

export function clearSurfaceGpuSlots<TUniforms>(state: SurfaceGpuState<TUniforms>, internal?: HostInternal): void {
  const { materialSlot, uploadedMaterial, geo, tex, shadow, shadowApart, padDraw, edgeLight } = state
  state.materialSlot = null
  state.attributesMissing = null
  state.uploadedMaterial = null
  state.bodyCapture = null
  state.padCapture = null
  state.padShrink = null
  state.geo = null
  state.geometryParameters = null
  state.tex = null
  state.shadow = null
  state.shadowApart = null
  state.padDraw = null
  state.edgeLight = null
  state.upload.lastPaint = -1

  const runDispose = () => {
    shadow?.dispose()
    shadowApart?.dispose()
    padDraw?.dispose()
    edgeLight?.dispose()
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
  crossing: CrossingState, state: SurfaceGpuState<TUniforms>, drawsInScene: boolean, finishUnavailable: boolean, nowMs: number,
): boolean {
  if (!drawsInScene) return !state.tex?.uploaded() || !captureWaitOver(crossing, nowMs)
  return materialRefusal(state, finishUnavailable) === null
}

/** Whether a WebGPU Surface still needs a demand-loop work claim on its host. */
export function needsSurfaceWorkClaim<TUniforms>(
  crossing: CrossingState,
  state: SurfaceGpuState<TUniforms>,
  drawsInScene: boolean,
  finishUnavailable: boolean,
  revealPending: boolean,
  /** The host's frame clock (HostInternal.frameClockMs). */
  nowMs: number,
): boolean {
  if (!crossingDraws(crossing.phase).gl) return false
  if (crossing.phase === 'lifting') return liftNeedsWork(crossing, state, drawsInScene, finishUnavailable, nowMs)
  const { materialSlot, upload, bodyCapture, padCapture } = state
  if (crossing.phase === 'landing') return true
  // A ramp held behind a reveal section that has not opened waits for the section, and opening wakes the host.
  if (crossing.ramp < 1 && !revealPending) return true
  const material = materialSlot?.material
  const compiling = material && (!material.isReady() || material.isPending?.())
  // A shadow claims nothing: each of its loads and compiles invalidates the host when it settles, either way.
  return Boolean(bodyCapture?.nativeFrame || padCapture?.nativeFrame || upload.extraUploads > 0 || compiling)
}
