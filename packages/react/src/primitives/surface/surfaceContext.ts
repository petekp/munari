// What a Surface hands its compound children, in two layers.
//
// The ROOT layer is identity: the store, the host, the wiring style, and
// the part ledger. The PART layer is one source: its runtime, its measured
// box, and the presenter bookkeeping. They are separate contexts because a
// multi-part Surface has one root and several parts, and a presenter needs
// to name exactly one of them.
//
// The wiring style is decided once, at the root, by where the root was
// declared — `canvas` when an R3F host is above it, `page` otherwise — and
// every composition diagnostic reads it. It is not a prop: a caller who
// could set it could claim a page slot that does not exist, and the fault
// would surface as a DOM presentation that silently never appears.

import { createContext, use, useCallback, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import type * as THREE from 'three'
import type { UniformNode } from 'three/webgpu'
import type { SurfaceChrome, SurfacePartId } from '@munari/core'
import { surfaceStoreOf } from './surfaceHandle'
import type { SurfaceStore, SurfaceHandle } from './surfaceHandle'
import type { SurfaceHost } from './surfaceHostRegistry'
import type { SurfaceSourceRuntime, SurfaceSize } from './surfaceSourceRuntime'
import type { SurfaceFinish } from './surfaceFinish'

/** Where the root was declared — which decides what it may contain. */
export type SurfaceWiring = 'page' | 'canvas'

/** The identity a public context-reading hook may safely inherit. */
export interface SurfaceHandleValue {
  readonly handle: SurfaceHandle
  readonly store: SurfaceStore
}

export interface SurfaceRootValue {
  readonly store: SurfaceStore
  readonly controllerActive: boolean
  readonly handle: SurfaceHandle
  readonly host: SurfaceHost | null
  readonly canvasId: string | undefined
  readonly name: string | undefined
  /**
   * This root's own identity among every root on the page, minted at mount
   * and stable for its lifetime.
   *
   * Every cross-tree registration is keyed by it. The name cannot be: it is
   * optional, so two unnamed Surfaces declared in one Canvas would publish
   * their sources under the same key and the registry — which replaces by
   * key — would keep one of them and drop the other's content on the floor.
   */
  readonly instanceId: string
  readonly wiring: SurfaceWiring
  /** The measured page box for a part, from its DOM presentation. */
  reportMeasuredSize(id: SurfacePartId, size: SurfaceSize | null): void
  measuredSize(id: SurfacePartId): SurfaceSize | null
  /** Every live part runtime, for readiness and anchor reads. */
  partRuntime(id: SurfacePartId): SurfaceSourceRuntime | null
}

export interface SurfacePartValue {
  readonly id: SurfacePartId
  readonly runtime: SurfaceSourceRuntime | null
  readonly size: SurfaceSize
  /** The container the source content is rendered into, once it exists. */
  readonly captureRoot: HTMLElement | null
  /** The live page-side element, when a DOM presentation is mounted. */
  readonly pageRoot: HTMLElement | null
  readonly pageContent?: () => HTMLElement | null
  /** Authored React content supplied to the internal source host's portal. */
  readonly source: ReactNode | undefined
  setPageRoot(el: HTMLElement | null): void
  /** The page box a DOM presentation measured, when `size` is unauthored. */
  setMeasuredSize(size: SurfaceSize | null): void
  /** The content root's measured radii and shadows. Absent or null: no paint has been measured yet. */
  readonly chrome?: SurfaceChrome | null
}

/**
 * The part id a single-source Surface uses when the caller names none.
 *
 * A real id rather than `undefined`: the readiness ledger, the anchor map,
 * and the part publication are all keyed by part, and giving the common
 * case a name means those three have one code path instead of two.
 */
export const DEFAULT_PART: SurfacePartId = 'default'

/**
 * What a material mounted in a presenter's material slot needs from it.
 *
 * The uniform objects are the PRESENTER's, shared by reference: a radius
 * change is a value write into these, so a material that splices the mask
 * must wire the same objects rather than allocate its own — a private copy
 * compiles fine and then never moves.
 */
export interface SurfaceMaterialValue {
  /** The presenter's corner radii in source CSS px, written in place. */
  readonly radii: UniformNode<'vec4', THREE.Vector4>
  /** The source's CSS size, written in place. */
  readonly size: UniformNode<'vec2', THREE.Vector2>
  /** 1 where the capture carries the rounded corners in its own alpha, written in place. */
  readonly carried: UniformNode<'float', number>
  /** True when the presenter was asked to honor the capture's alpha. */
  readonly transparent: boolean
  /**
   * Run `callback` in the mesh's `onBeforeRender`, before each draw, after
   * the presenter has set that pass's color, depth and stencil writes on the
   * material. A write flag the callback changes is put back after the draw.
   * A material's own `onBeforeRender` never runs on WebGPURenderer.
   */
  readonly beforeDraw: (callback: () => void) => () => void
  /**
   * Keep the presenter's first material from compiling, and so from drawing,
   * until the returned release: for a material still waiting on something
   * its shader is built from. A presenter that has drawn ignores it.
   */
  readonly hold: () => () => void
  /**
   * Keep the presenter's first material from drawing, while it compiles,
   * until the returned release: for a mesh that has to appear with it. A
   * presenter that has drawn ignores it.
   */
  readonly holdDraw: () => () => void
  /**
   * Report, until the returned release, that the material cannot be built,
   * such as a finish whose code failed to load. The Surface then reports
   * 'material-unavailable', and the landing law leaves the presenter out, so
   * no Surface waits for it.
   */
  readonly fail: () => () => void
  /** True when the mesh is placed over its DOM box (`placement="match-dom"`), so it shares the camera's rotation. */
  readonly facesCamera: boolean
  /** The Surface's finish, or null when it has none. */
  readonly finish: SurfaceFinish | null
}

export const SurfaceMaterialContext = createContext<SurfaceMaterialValue | null>(null)

/**
 * The stand-in texture inside `<Surface.Prewarm>`, which has no Surface to
 * read one from. A pipeline depends on the shader, not on which texture is
 * bound, so a material built around it builds the pipeline the presenter's
 * material will need.
 */
export const SurfacePrewarmContext = createContext<THREE.Texture | null>(null)

export const SurfaceRootContext = createContext<SurfaceRootValue | null>(null)
export const SurfaceHandleContext = createContext<SurfaceHandleValue | null>(null)
export const SurfacePartContext = createContext<SurfacePartValue | null>(null)

/**
 * True inside the copy of a page-declared presentation that the host is
 * rendering in the Canvas.
 *
 * The same element runs in both trees: once in the page, where it registers
 * and renders nothing, and once inside the Canvas, where it draws. Without
 * this flag the Canvas-side copy would read `wiring === 'page'` from the
 * bridged root context and register itself again, forever.
 */
export const SurfaceTunnelContext = createContext(false)

export function useSurfaceRoot(component: string): SurfaceRootValue {
  const root = use(SurfaceRootContext)
  if (!root) {
    throw new Error(
      `munari: <${component}> needs an enclosing <Surface.Root> or <SceneSurface.Root>.`,
    )
  }
  return root
}

export function useSurfacePart(component: string): SurfacePartValue {
  const part = use(SurfacePartContext)
  if (!part) {
    throw new Error(
      `munari: <${component}> needs an HTML part. Put it inside the <Surface.Mesh> ` +
        'that presents a <Surface.HTML> or <SceneSurface.HTML> part.',
    )
  }
  return part
}

/**
 * The Surface texture, for a custom material.
 *
 * Never null in that position: `Surface.Mesh` mounts a custom material
 * only after a configured texture exists, so the material's first render
 * already samples real pixels rather than binding null and waiting for a
 * re-render that a memoized material may never take.
 *
 * The texture holds premultiplied color in the page's sRGB encoding
 * (decisions.md #5). A stock Three material reads it as linear and draws it
 * too bright. Sample it in a node material and return the sample through
 * `encodedOutput`, or pass it through `decodeSurfaceColor` for linear
 * maths and return that through `premultipliedOutput`.
 *
 * Its `repeat` and `offset` select the Surface's border box inside the
 * store, which can hold a pad for the root's outer chrome (decisions.md #97).
 * `texture(tex)` and its `.sample(uv)` apply them, so uv 0..1 is the box.
 * `texture(tex, uv)` skips them and samples the whole store.
 */
export function useSurfaceTexture(): THREE.Texture {
  return useSurfaceTextureFor('useSurfaceTexture()')
}

/** `useSurfaceTexture` for a hook or component that builds on it and must name itself in the error. */
export function useSurfaceTextureFor(caller: string): THREE.Texture {
  const prewarm = use(SurfacePrewarmContext)
  const part = use(SurfacePartContext)
  if (prewarm) return prewarm
  if (!part) {
    throw new Error(
      `munari: ${caller} must be used inside the component passed as the \`material\` ` +
        'of a <Surface.Mesh> that presents a <Surface.HTML> or <SceneSurface.HTML> part.',
    )
  }
  const texture = part.runtime?.texture()
  if (!texture) {
    throw new Error(
      `munari: ${caller} found no texture. It is only valid inside a ` +
        'material passed to <Surface.Mesh material={…}>, which Munari mounts ' +
        'after the texture exists.',
    )
  }
  return texture
}

/**
 * ANOTHER Surface's texture, named by handle rather than by position.
 *
 * The law `useSurfaceTexture` implies — a material reaches the Surface it
 * is mounted in — is a statement about the material slot, not about the
 * runtime. A source rasterizes, uploads, and versions its texture with ZERO
 * presenters registered: no crossing, no mesh, no DOM presentation, nothing
 * composited anywhere (decisions.md #36). Measured 2026-08-22
 * (docs/spikes/cross-surface-sampling.md):
 * a source capture with no presenter held `texture.version` climbing
 * 175 → 318 over 1.2s, under
 * `frameloop="demand"` as well as `"always"`, while a static control held
 * exactly still. That is what lets one material mix two live captures —
 * the second texture supplies pixels independently of the first presenter.
 * For a separate capture without a Surface handoff, use useElementCapture
 * or CaptureContent instead of declaring a Surface without presentations.
 *
 * Null, unlike `useSurfaceTexture`, and the difference is load-bearing. In
 * the material slot the texture is guaranteed because Munari mounts the
 * material after it exists; a handle names content whose source may mount
 * later, never, or in another tree entirely. A TSL `texture()` node cannot
 * hold `null`, so a node material binds a stand-in texture of its own and
 * swaps this one in when it answers, behind a uniform `has` flag. The
 * stand-in must be a texture no other node in the material starts on: three
 * 0.186 gives texture nodes that start on one texture a single binding,
 * which reads the first node built, so a later swap never reaches the GPU. Do not defer the material's own mount instead: a memoized
 * material may never take that back.
 */
export function useSurfaceTextureOf(
  handle: SurfaceHandle,
  part: SurfacePartId = DEFAULT_PART,
): THREE.Texture | null {
  const store = surfaceStoreOf(handle)
  // The runtime keeps ONE texture for its whole life and re-cuts storage
  // into it, so this reference is stable across every upload and every LOD
  // re-raster. `useSyncExternalStore` compares snapshots by reference: an
  // answer allocated per read would re-render every subscriber forever.
  const snapshot = useMemo(
    () => () => store.part(part)?.runtime?.texture() ?? null,
    [store, part],
  )
  return useSyncExternalStore(store.subscribeParts, snapshot, snapshot)
}

/**
 * The container Munari renders this part's source content into.
 *
 * Null until the source exists. A scene that has to write on the captured
 * DOM directly — a CSS custom property the content sizes itself from, a
 * class that lasts one gesture — reaches it here rather than through a
 * query for the parked element.
 */
export function useSurfaceSourceRoot(): HTMLElement | null {
  return useSurfacePart('useSurfaceSourceRoot').captureRoot
}

/** What a child can learn about the skin it is drawn on. */
export interface SurfaceChromeState {
  chrome: SurfaceChrome | null
  width: number
  height: number
}

/**
 * The measured DOM chrome (corner radii, outer box-shadow layers) and the
 * CSS box it was measured in. Null chrome means no measurement has landed
 * yet, not "no chrome" — an outer shadow paints OUTSIDE the layout box, so
 * the rasterizer never captures it and a scene that wants it renders it.
 */
export function useSurfaceChrome(): SurfaceChromeState {
  const part = useSurfacePart('useSurfaceChrome')
  return {
    chrome: part.chrome ?? null,
    width: part.size[0],
    height: part.size[1],
  }
}

/**
 * A stable GETTER for the box the last COMPLETED paint actually rasterized,
 * which during a resize trails the box the Surface currently measures.
 *
 * Deliberately not React state: a paint landing must not re-render the tree
 * to report it, and a frame-loop consumer wants the freshest answer at the
 * moment it samples. A material blending its own raster against something
 * live reads this to know whether the two are even the same generation.
 */
export function useSurfacePaintedSize(): () => readonly [number, number] {
  const part = useSurfacePart('useSurfacePaintedSize')
  const runtime = part.runtime
  return useCallback(() => runtime?.paintedSize() ?? [0, 0], [runtime])
}

let nextInstanceSeq = 0

/** A fresh root instance id. One per `<Surface>` declaration, ever. */
export function nextSurfaceInstanceId(): string {
  return `surface-${nextInstanceSeq++}`
}

/**
 * The registry key for one part's source.
 *
 * Instance first, part second, and the name nowhere: the registry replaces
 * by key, so any two live Surfaces sharing a key means one of them loses
 * its content on the next commit.
 */
export function sourceContentKey(instanceId: string, part: SurfacePartId): string {
  return `${instanceId}:${String(part)}`
}
