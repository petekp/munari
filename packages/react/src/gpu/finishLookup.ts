// Lazy SurfaceFinish dispatcher — routes `finish` props onto dynamically loaded
// compiled MaterialManifests (`finishOpaque`, `finishLayered`, `finishTransmissive`)
// with zero runtime TypeGPU or Three.js dependencies.
//
// The law: uniform edits pack directly into `@group(1)` with dirty-checking so
// static frames write zero buffers (`decisions.md #79`); variant switches keep the
// active pipeline drawing until the replacement finishes compiling asynchronously.
// A canvas's first panel, or losing it, is such a switch: only a canvas with a
// panel pays for the panel's code (reflectedPanelAuthor.ts).
// A shader that could not load leaves the handle `unavailable`, not rejected, and
// loads again while the handle lives. A shader that does not compile rejects.
//
// Ownership: `@petepetrash/munari/gpu`.

import {
  grainTurn,
  resolveFinish,
  type FinishValues,
  type SurfaceDetailKind,
  type SurfaceFinish,
} from '../primitives/surface/surfaceFinish'
import { lazyModule, type LazyModule } from '@munari/core'
import { FINISH_KIND_READS_BACKDROP, selectFinishManifestKind, type FinishManifestKind } from './finishKind'
import { hexToLinearRgb } from '../lib/linearColor'
import { loadLtcModules } from './ltc'
import { createManifestMaterial, type ManifestMaterial, type MaterialManifest } from './manifest'
import type { Mat4 } from './math'
import { loadPlaneNormals } from './planeAttributes'
import type { GpuMaterial, GpuRenderer } from './webgpu'
import { finishBody, type SurfaceBody } from '../primitives/surface/surfaceBody'

type Tuple2 = readonly [number, number]
type Tuple4 = readonly [number, number, number, number]

export interface FinishManifestUniforms {
  readonly bodyColor: Tuple4
  readonly rimColor: Tuple4
  readonly sheenColor: Tuple4
  readonly pbr: Tuple4
  readonly coat: Tuple4
  readonly anisoFilm: Tuple4
  readonly filmParams: Tuple4
  readonly detail: Tuple4
  readonly crackleLight: Tuple4
  readonly sheenTrans: Tuple4
  readonly grain: Tuple2
}

interface FinishVariant {
  readonly key: string
  readonly kind: FinishManifestKind
  readonly doubleSided: boolean
  readonly hasPanel: boolean
  readonly hasBody: boolean
  material: ManifestMaterial<FinishManifestUniforms> | null
}

export interface GpuFinishHandle extends GpuMaterial {
  /** The body the displayed variant paints, which trails the requested finish until that variant is ready. */
  readonly body: SurfaceBody
  readonly updateFinish: (finish: SurfaceFinish) => void
  /** Build for a canvas with a panel of its own, or without one. */
  readonly setPanel: (hasPanel: boolean) => void
  /** Whether the requested variant's shader failed to load and a retry has yet to load it. */
  readonly unavailable: () => boolean
}

const DETAIL_ID = {
  'orange-peel': 1,
  brushed: 2,
  pile: 3,
  glaze: 4,
  crumple: 5,
  fiber: 6,
  dots: 7,
  honeycomb: 8,
} as const satisfies Record<SurfaceDetailKind, number>

function packSurfaceColors(resolved: FinishValues) {
  const body = hexToLinearRgb(resolved.color)
  const rim = hexToLinearRgb(resolved.edge.rimColor)
  const sheen = resolved.sheen
  const sheenRgb = hexToLinearRgb(sheen ? sheen.color : '#ffffff')
  return {
    bodyColor: [body[0], body[1], body[2], resolved.color !== null ? 1 : 0] as const,
    rimColor: [rim[0], rim[1], rim[2], resolved.edge.rimColor !== null ? 1 : 0] as const,
    sheenColor: [sheenRgb[0], sheenRgb[1], sheenRgb[2], sheen ? sheen.amount : 0] as const,
  }
}

const DEFAULT_COAT = { amount: 0, roughness: 0.1 } as const
const DEFAULT_ANISO = { amount: 0, rotation: 0 } as const
const DEFAULT_FILM = { amount: 0, ior: 1.4, thickness: 380, variation: 0.3, scale: 120 } as const
const DEFAULT_TRANS = { amount: 0, thickness: 0, dispersion: 0 } as const

function packOpticalUniforms(resolved: FinishValues) {
  const coat = resolved.coat ?? DEFAULT_COAT
  const aniso = resolved.anisotropy ?? DEFAULT_ANISO
  const film = resolved.film ?? DEFAULT_FILM
  const trans = resolved.transmission ?? DEFAULT_TRANS
  const scatter = resolved.scatter
  const sheen = resolved.sheen
  return {
    pbr: [resolved.roughness, resolved.metalness, resolved.ior, resolved.specularIntensity] as const,
    coat: [coat.amount, coat.roughness, resolved.edge.width, resolved.text === 'lit' ? 1 : 0] as const,
    anisoFilm: [aniso.amount, aniso.rotation - grainTurn(resolved), film.amount, film.ior] as const,
    filmParams: [film.thickness, film.variation, film.scale, scatter ? scatter.amount : 0] as const,
    sheenTrans: [sheen ? sheen.roughness : 0.35, trans.amount, trans.thickness, trans.dispersion] as const,
  }
}

/** Packs resolved `SurfaceFinish` values into the `FinishUniforms` struct layout. */
export function packFinishUniforms(resolved: FinishValues): FinishManifestUniforms {
  const { detail, crackle } = resolved
  const turn = grainTurn(resolved)
  return {
    ...packSurfaceColors(resolved),
    ...packOpticalUniforms(resolved),
    detail: [detail ? DETAIL_ID[detail.kind] : 0, detail?.scale ?? 24, detail?.depth ?? 0.01, crackle?.amount ?? 0],
    crackleLight: [crackle?.scale ?? 40, resolved.emissiveIntensity, resolved.environment === 'gradient' ? 1 : 0, resolved.lightGain],
    grain: [Math.cos(turn), Math.sin(turn)],
  }
}

const UNIFORM_KEYS = [
  'bodyColor', 'rimColor', 'sheenColor', 'pbr', 'coat',
  'anisoFilm', 'filmParams', 'detail', 'crackleLight', 'sheenTrans', 'grain',
] as const satisfies readonly (keyof FinishManifestUniforms)[]

function uniformsEqual(a: FinishManifestUniforms | null, b: FinishManifestUniforms): boolean {
  if (!a) return false
  for (const k of UNIFORM_KEYS) {
    const va = a[k]
    const vb = b[k]
    for (let i = 0; i < va.length; i++) if (va[i] !== vb[i]) return false
  }
  return true
}

type FinishManifest = MaterialManifest<FinishManifestUniforms>

const SHADER_FAILURE = 'a finish shader could not load, so Surfaces that use it keep the look they have.'

// The pipeline's layout waits for the softbox tables, and glass waits for the blur, so a shader loads with
// what its compile needs, and one retry covers them all.
const withTables = (manifest: Promise<FinishManifest>, ...code: readonly Promise<object>[]): Promise<FinishManifest> =>
  Promise.all([manifest, loadLtcModules(), loadPlaneNormals(), ...code]).then(([loaded]) => loaded)

const FINISH_MANIFESTS = {
  opaque: lazyModule(() => withTables(import('./finishes/finishOpaque.gen').then((m) => m.finishOpaqueManifest), import('./staticTextures')), SHADER_FAILURE),
  layered: lazyModule(() => withTables(import('./finishes/finishLayered.gen').then((m) => m.finishLayeredManifest), import('./staticTextures')), SHADER_FAILURE),
  transmissive: lazyModule(() => withTables(import('./finishes/finishTransmissive.gen').then((m) => m.finishTransmissiveManifest), import('./staticTextures'), import('./backdropBlur')), SHADER_FAILURE),
} satisfies Record<FinishManifestKind, LazyModule<FinishManifest>>

/** Creates a dynamic `GpuFinishHandle` backed by lazily compiled finish manifests. */
export function createGpuFinishMaterial(
  renderer: GpuRenderer,
  initialFinish: SurfaceFinish,
  initialPanel: boolean,
  onVariantChange?: () => void,
  manifests: Readonly<Record<FinishManifestKind, LazyModule<FinishManifest>>> = FINISH_MANIFESTS,
): GpuFinishHandle {
  let disposed = false
  let active: ManifestMaterial<FinishManifestUniforms> | null = null
  let pending: FinishVariant | null = null
  let activeKey = ''
  const initial = resolveFinish(initialFinish)
  let requestedKind = selectFinishManifestKind(initial)
  let requestedDouble = initial.side === 'double'
  let requestedHasBody = initial.color !== null
  let hasPanel = initialPanel
  let requestedBody = finishBody(initial)
  let body = requestedBody
  let latestUniforms = packFinishUniforms(initial)
  let uploadedUniforms: FinishManifestUniforms | null = null

  let firstReady: (() => void) | undefined
  let firstFailed: ((reason: Error) => void) | undefined
  const ready = new Promise<void>((resolve, reject) => {
    firstReady = resolve
    firstFailed = reject
  })

  const cancelPending = () => {
    const obsolete = pending
    pending = null
    obsolete?.material?.dispose()
  }

  const compileVariant = async (request: FinishVariant, base: FinishManifest): Promise<void> => {
    let next: ManifestMaterial<FinishManifestUniforms>
    try {
      next = createManifestMaterial(renderer, {
        ...base,
        cullMode: request.doubleSided ? 'none' : 'back',
        // A finish without a body leaves pixels partly clear, and depth written there would hide the rest of its own card.
        depthWrite: request.hasBody,
        constants: { ...base.constants, finishHasPanel: request.hasPanel ? 1 : 0 },
      })
      request.material = next
      await next.ready
      if (pending !== request) return
      next.setUniforms(latestUniforms)
    } catch (error) {
      if (pending !== request) return
      cancelPending()
      if (!active) firstFailed?.(error instanceof Error ? error : new Error(String(error)))
      else onVariantChange?.()
      return
    }
    const previous = active
    active = next
    activeKey = request.key
    pending = null
    uploadedUniforms = latestUniforms
    body = requestedBody
    previous?.dispose()
    firstReady?.()
    onVariantChange?.()
  }

  const startVariant = (key: string): void => {
    cancelPending()
    const kind = requestedKind
    const request: FinishVariant = { key, kind, doubleSided: requestedDouble, hasPanel, hasBody: requestedHasBody, material: null }
    pending = request
    const compileOnceLoaded = (): boolean => {
      const manifest = manifests[kind](loadSettled)
      if (manifest) void compileVariant(request, manifest)
      return manifest !== null
    }
    const loadSettled = () => {
      if (pending === request && !compileOnceLoaded()) onVariantChange?.()
    }
    compileOnceLoaded()
  }

  const unavailable = () => pending !== null && (manifests[pending.kind].failed() || pending.material?.unavailable?.() === true)

  /** Show what was last asked for: at once when the displayed pipeline can, else once the one that can has built. */
  const showRequested = (): void => {
    const key = `${requestedKind}|${String(requestedDouble)}|${String(hasPanel)}|${String(requestedHasBody)}`
    if (key !== activeKey) {
      if (key !== pending?.key) startVariant(key)
      return
    }
    cancelPending()
    if (active && !uniformsEqual(uploadedUniforms, latestUniforms)) {
      active.setUniforms(latestUniforms)
      uploadedUniforms = latestUniforms
    }
    body = requestedBody
  }

  showRequested()

  return {
    ready,
    get body() { return body },
    isReady: () => Boolean(active?.isReady()),
    isPending: () => pending !== null && !unavailable(),
    unavailable,
    usesDynamicFrameOffset: true,
    get needsBackdrop() {
      return active ? Boolean(active.needsBackdrop) : FINISH_KIND_READS_BACKDROP[requestedKind]
    },
    get shadowMask() {
      return active?.shadowMask
    },
    get deformsVertices() {
      return Boolean(active?.deformsVertices)
    },
    get extraAttributes() {
      return active?.extraAttributes
    },
    writeCustomUniforms() {},
    updateFrameUniforms(_m: Mat4, _w: Mat4) {},
    updateFinish(finish: SurfaceFinish) {
      if (disposed) return
      const nextResolved = resolveFinish(finish)
      requestedKind = selectFinishManifestKind(nextResolved)
      requestedDouble = nextResolved.side === 'double'
      requestedHasBody = nextResolved.color !== null
      latestUniforms = packFinishUniforms(nextResolved)
      requestedBody = finishBody(nextResolved)
      showRequested()
    },
    setPanel(next: boolean) {
      if (disposed || next === hasPanel) return
      hasPanel = next
      showRequested()
    },
    ensureBindGroup: (view, sampler) => active?.ensureBindGroup(view, sampler) ?? null,
    extraBindGroups: () => active?.extraBindGroups?.() ?? [],
    pipelineFor: (colorWrite) => active?.pipelineFor(colorWrite) ?? null,
    vertexStage: () => (disposed ? null : active ? (active.vertexStage?.() ?? null) : undefined),
    dispose() {
      disposed = true
      cancelPending()
      active?.dispose()
      active = null
      firstReady?.()
    },
  }
}
