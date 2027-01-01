// Surface material ownership — the displayed pipeline stays usable until its replacement is ready.
// Different factories and Surfaces may own the same handle. Acquire it before retiring the old selection.
//
// A finish whose module has not loaded yet gets a stand-in handle that never becomes ready, as a
// finish still compiling, so the Surface draws in the scene from its first lifting frame. With no
// material at all, its frames recorded no draw and no landing entry, and the plain card below
// Glass Refract landed over its page copy in every cold switch (probe:lift-cover slow-finish, m2,
// 2026-12-11).

import { finishBody, type SurfaceBody } from '../primitives/surface/surfaceBody'
import { resolveFinish, type SurfaceFinish } from '../primitives/surface/surfaceFinish'
import { FINISH_KIND_READS_BACKDROP, selectFinishManifestKind } from './finishKind'
import type { GpuFinishHandle } from './finishLookup'
import { retainGpuMaterial } from './materialLifetime'
import { createManifestMaterial, unlitSurfaceManifest, usesUnlitSurfaceShader } from './manifest'
import { isManifestMaterial } from './surfaceDom'
import type { FinishModule } from './surfaceModuleLoaders'
import type { SurfaceGpuState } from './surfaceResources'
import type { GpuMaterial, GpuMaterialFactory, GpuRenderer } from './webgpu'

type MaterialView = { readonly format: 'rgba8unorm' | 'rgba8unorm-srgb' } & (
  | { readonly kind: 'finish'; readonly material: GpuFinishHandle }
  | { readonly kind: 'unlit' | 'custom'; readonly material: GpuMaterial }
)

export interface SurfaceMaterialPresentation {
  readonly material: GpuMaterial
  readonly shown: MaterialView
  readonly release: () => void
}

export interface SurfaceMaterialSlot extends SurfaceMaterialPresentation {
  readonly source: GpuMaterialFactory | 'finish' | 'loading-finish' | undefined
  readonly finish?: GpuFinishHandle
  rejected?: true
}

interface MaterialSelection<T> {
  readonly owner: Pick<SurfaceGpuState<T>, 'materialSlot' | 'uploadedMaterial'>
  readonly renderer: GpuRenderer
  readonly finish: SurfaceFinish | undefined
  readonly finishMod: FinishModule | null
  /** Whether the canvas has a panel when a finish is first built. The upload keeps a built one in step. */
  readonly hasPanel: boolean
  readonly factory: GpuMaterialFactory | undefined
  readonly manifestFormat?: MaterialView['format']
  readonly uniforms: T | undefined
  readonly invalidate: () => void
  readonly deferDispose?: (fn: () => void) => void
}

const presentations = new WeakMap<GpuMaterial, () => MaterialView>()

export function retainSurfaceView(view: MaterialView, source?: SurfaceMaterialSlot['source']): SurfaceMaterialSlot {
  if (source === 'finish') presentations.set(view.material, () => view)
  const presentation = presentations.get(view.material)
  return {
    material: view.material, source,
    finish: source === 'finish' && view.kind === 'finish' ? view.material : undefined,
    get shown() { return presentation?.() ?? view },
    release: retainGpuMaterial(view.material),
  }
}

function setUniforms<T>(material: GpuMaterial, values: T | undefined): void {
  if (values !== undefined && isManifestMaterial<T>(material)) material.setUniforms(values)
}

const loadingFinishes = new WeakSet<GpuMaterial>()

function createLoadingFinish(initial: SurfaceFinish): GpuFinishHandle {
  let body: SurfaceBody = finishBody(initial)
  let needsBackdrop = false
  const updateFinish = (finish: SurfaceFinish) => {
    const resolved = resolveFinish(finish)
    body = finishBody(resolved)
    needsBackdrop = FINISH_KIND_READS_BACKDROP[selectFinishManifestKind(resolved)]
  }
  updateFinish(initial)
  const handle: GpuFinishHandle = {
    ready: new Promise<void>(() => {}),
    get body() { return body },
    get needsBackdrop() { return needsBackdrop },
    updateFinish,
    setPanel() {},
    isReady: () => false,
    isPending: () => true,
    unavailable: () => false,
    usesDynamicFrameOffset: false,
    writeCustomUniforms() {},
    ensureBindGroup: () => null,
    pipelineFor: () => null,
    vertexStage: () => undefined,
    updateFrameUniforms() {},
    dispose() {},
  }
  loadingFinishes.add(handle)
  return handle
}

function createSelection<T>({ renderer, finish, finishMod, hasPanel, factory, manifestFormat, invalidate }: MaterialSelection<T>): SurfaceMaterialSlot {
  if (finish) {
    if (!finishMod) return retainSurfaceView({ material: createLoadingFinish(finish), kind: 'finish', format: 'rgba8unorm' }, 'loading-finish')
    const material = finishMod.createGpuFinishMaterial(renderer, finish, hasPanel, invalidate)
    return retainSurfaceView({ material, kind: 'finish', format: 'rgba8unorm' }, 'finish')
  }
  const material = factory ? factory.create(renderer) : createManifestMaterial(renderer, unlitSurfaceManifest)
  const kind = usesUnlitSurfaceShader(material) ? 'unlit' : 'custom'
  return retainSurfaceView({ material, kind, format: factory?.sampleViewFormat ?? manifestFormat ?? 'rgba8unorm' }, factory)
}

function waitForReplacement<T>(
  displayed: MaterialView,
  next: SurfaceMaterialSlot,
  deferDispose?: (fn: () => void) => void,
): SurfaceMaterialSlot {
  let active = retainSurfaceView(displayed)
  let pending: SurfaceMaterialSlot | null = next
  let queuedUniforms: T | undefined
  const releaseLater = (slot: SurfaceMaterialSlot | null) => {
    if (!slot) return
    if (deferDispose) deferDispose(slot.release)
    else slot.release()
  }
  const dropPending = () => {
    const retired = pending
    pending = null
    queuedUniforms = undefined
    releaseLater(retired)
  }
  const ready = next.material.ready.then(() => {
    if (!pending) return
    setUniforms(next.material, queuedUniforms)
    if (!pending) return
    const retired = active
    active = next
    pending = null
    queuedUniforms = undefined
    releaseLater(retired)
  }).catch(dropPending)

  const presenter: GpuMaterial & { setUniforms(values: T): void } = {
    ready,
    isReady: () => active.material.isReady(),
    isPending: () => (pending !== null && !pending.material.unavailable?.()) || Boolean(active.material.isPending?.()),
    unavailable: () => pending?.material.unavailable?.() === true,
    get usesDynamicFrameOffset() { return active.material.usesDynamicFrameOffset },
    get needsBackdrop() { return active.material.needsBackdrop },
    get deformsVertices() { return active.material.deformsVertices },
    get shadowMask() { return active.material.shadowMask },
    get extraAttributes() { return active.material.extraAttributes },
    setUniforms(values) {
      if (pending) queuedUniforms = values
      setUniforms(active.material, values)
    },
    writeCustomUniforms: data => active.material.writeCustomUniforms(data),
    ensureBindGroup: (view, sampler) => active.material.ensureBindGroup(view, sampler),
    extraBindGroups: () => active.material.extraBindGroups?.() ?? [],
    pipelineFor: colorWrite => active.material.pipelineFor(colorWrite),
    vertexStage: () => (active.material.vertexStage ? active.material.vertexStage() : null),
    updateFrameUniforms: (mvp, modelWorld, size, radii) => active.material.updateFrameUniforms(mvp, modelWorld, size, radii),
    dispose() {
      try { dropPending() } finally { active.release() }
    },
  }
  presentations.set(presenter, () => active.shown)
  return {
    get material() { return pending ? presenter : active.material },
    get shown() { return active.shown },
    get finish() { return pending || active === next ? next.finish : undefined },
    source: next.source,
    release: retainGpuMaterial(presenter),
  }
}

function prepareSelection<T>(params: MaterialSelection<T>, current: SurfaceMaterialSlot | null): SurfaceMaterialSlot {
  const shown = params.owner.uploadedMaterial?.shown ?? current?.shown
  const next = createSelection(params)
  let selected = next
  try {
    setUniforms(next.material, params.uniforms)
    if (shown && shown.material !== next.material && shown.material.isReady() && !next.material.isReady()) {
      selected = waitForReplacement<T>(shown, next, params.deferDispose)
    }
  } catch (error) {
    void next.material.ready.catch(() => {})
    next.release()
    throw error
  }
  void selected.material.ready.then(() => {
    if (params.owner.materialSlot === selected) params.invalidate()
  }, () => {
    if (params.owner.materialSlot !== selected) return
    selected.rejected = true
    params.invalidate()
  })
  return selected
}

export function selectSurfaceMaterial<T>(params: MaterialSelection<T>): void {
  const { owner, finish, factory, uniforms } = params
  const current = owner.materialSlot
  if (finish && current?.finish && !current.rejected) {
    const keepsBodyOwner = (current.finish.body.color !== null) === (finish.color != null)
    if (keepsBodyOwner) {
      current.finish.updateFinish(finish)
      return
    }
  }
  if (!finish && current && current.source === factory) {
    setUniforms(current.material, uniforms)
    return
  }
  if (finish && !params.finishMod && current?.source === 'loading-finish') {
    const { shown } = current
    if (shown.kind === 'finish' && loadingFinishes.has(shown.material)) shown.material.updateFinish(finish)
    return
  }
  owner.materialSlot = prepareSelection(params, current)
  if (current) {
    if (params.deferDispose) params.deferDispose(current.release)
    else current.release()
  }
}
