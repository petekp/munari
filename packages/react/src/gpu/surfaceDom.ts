// WebGPU Surface DOM helpers & shared types — capture reparenting,
// pose mapping, and upload sync.
//
// The law: HTML stays alive in React's tree (native inputs, focus, selection,
// ARIA).
//
// Ownership: pure DOM/pose helpers & public Surface prop types live here;
// `Surface.tsx` owns React state, lifecycles, and host registration.

import { useCallback, useMemo, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type Ref } from 'react'
import {
  DEFAULT_TIERS,
  captureEngine,
  chromeEquals,
  clampScale,
  maxTier,
  measureSurfaceChrome,
  type CrossingPhase,
  type DomTextureSource,
  type PixelGridSnap,
  type SurfaceChrome,
} from '@munari/core'
import type { CanvasViewport } from '../primitives/surface/canvasViewport'
import type { PageTarget } from '../primitives/pageTarget'
import { markSourceRoot } from '../primitives/surface/surfaceElementParts'
import { insertRetained } from '../primitives/retainedMove'
import { pageSlotStyle, type SurfaceBody } from '../primitives/surface/surfaceBody'
import type { SurfaceFinish } from '../primitives/surface/surfaceFinish'
import type { SurfaceEdgeLight } from '../primitives/surface/edgeLightLaw'
import type { SurfaceLiveFallback } from '../primitives/surface/surfaceSupport'
import type { ManifestMaterial, MaterialManifest } from './manifest'
import type { SurfaceSegmentAxis } from './surfacePlane'
import type { SurfaceTexture } from './surfaceTextureHandle'
import type { SurfaceShadowOptions } from './surfaceShadow'
import type { SurfaceStatus, SurfaceStatusCode, SurfaceViewPresentation } from '../primitives/surface/surfaceStatus'
import {
  mat4FromPositionEulerScale,
  mat4Invert,
  mat4Multiply,
  type Mat4,
} from './math'
import type { SurfaceDeformPlace } from '../primitives/surface/surfaceDeformLaw'
import type { ContentBoxHistory } from '../primitives/surface/surfaceContentBoxes'
import type {
  GpuGeometry,
  GpuMaterial,
  GpuMaterialFactory,
  GpuSurfaceTexture,
} from './webgpu'
import { hostInternals, rendererFallback, type GpuHost, type GpuRendererStatus, type ViewportState } from './host'
import { useIsoLayoutEffect } from '../primitives/useIsoLayoutEffect'


function isBleedPair(bleed: number | readonly [number, number]): bleed is readonly [number, number] {
  return Array.isArray(bleed)
}

export function resolveBleed(bleed?: number | readonly [number, number]): readonly [number, number] {
  if (bleed === undefined) return [0, 0]
  if (isBleedPair(bleed)) return [Math.max(0, bleed[0]), Math.max(0, bleed[1])]
  const clamped = Math.max(0, bleed)
  return [clamped, clamped]
}

export function resolveRenderOrder(renderOrder?: number): number {
  return renderOrder !== undefined && Number.isFinite(renderOrder) ? renderOrder : 0
}

export function computeBleedUvRect(
  size: readonly [number, number],
  bleed: readonly [number, number],
): readonly [number, number, number, number] {
  if (bleed[0] === 0 && bleed[1] === 0) return [0, 0, 1, 1]
  const safeW = Math.max(1, size[0])
  const safeH = Math.max(1, size[1])
  return [bleed[0] / safeW, bleed[1] / safeH, (safeW + 2 * bleed[0]) / safeW, (safeH + 2 * bleed[1]) / safeH]
}

// ── public types ──────────────────────────────────────────────────────────

export interface SurfacePose {
  x: number
  y: number
  z: number
  rx?: number
  ry?: number
  rz?: number
  sx?: number
  sy?: number
  sz?: number
}

export interface SurfaceFrameContext<TUniforms = never> {
  /** Ms this frame advances the canvas clock: the time since the previous frame, up to 100 ms, and at most 33.3 ms on the first frame after the canvas was idle (decisions.md #114). */
  readonly dtMs: number
  readonly elapsedMs: number
  readonly progress: number
  readonly easedProgress: number
  readonly phase: CrossingPhase
  readonly presentation: SurfaceViewPresentation
  readonly size: readonly [number, number]
  readonly chrome: SurfaceChrome
  readonly geometry: GpuGeometry
  readonly material: GpuMaterial
  /**
   * The canvas's client rect, pixel ratio and camera distance. A frame that
   * reads `left` or `top` redraws whenever the page scrolls the canvas;
   * one that reads only the size draws nothing on scroll.
   */
  readonly viewport: CanvasViewport
  /** The page slot's client rect. Reading it redraws the canvas on scroll, as `viewport.left` does. */
  readonly pageRect: DOMRect | null
  /**
   * The pose that draws the Surface over its page slot, measured from the
   * canvas, so a scroll that moves both leaves it unchanged. With
   * `placement="manual"` it is the identity pose: use `matchDomPose` instead.
   */
  readonly basePose: SurfacePose
  readonly pose: SurfacePose
  setPose(pose: SurfacePose): void
  /** Snaps a pose to the device pixel grid, which depends on the canvas's position: calling it redraws the canvas on scroll. */
  snapPose(x: number, y: number, mag?: number): PixelGridSnap
  deform(place: SurfaceDeformPlace): void
  /**
   * Sets the per-vertex data a Material Manifest reads at `@location(slot + 2)`:
   * one value of the attribute's format for each of `geometry.vertexCount`
   * vertices. The Surface keeps it across material changes; a material that
   * declares no such location draws without it, and one that declares it
   * refuses with `material-attributes-missing` while it is unset or another
   * length (decisions.md #137).
   */
  setExtraAttribute(slot: number, data: Float32Array<ArrayBuffer>): void
  setUniforms(values: TUniforms): void
  setCustomUniforms(data: Float32Array<ArrayBuffer>): void
}

/** When a WebGPU Surface repaints its retained DOM capture. */
export type SurfaceRefreshMode = 'auto' | 'manual' | 'live'

export interface SurfaceProps<TUniforms = Record<string, never>> {
  readonly canvasId?: string
  readonly inScene?: boolean
  readonly exclusive?: boolean
  /** Moves this Surface's retained DOM node into the layout element holding `target.ref`. */
  readonly target?: PageTarget
  readonly size?: readonly [number, number]
  /**
   * Capture density, in texels per CSS px. `'auto'` (default) is the device scale, followed across zoom and display changes;
   * `'max'` is the highest tier the texture limit allows; a number pins it.
   */
  readonly resolution?: 'auto' | 'max' | number
  /**
   * What the capture follows.
   * - `'auto'` (default): the user's input, layout and every DOM change inside
   *   the Surface. Animations stay frozen.
   * - `'manual'`: skips DOM changes. It still repaints on input, focus, scroll,
   *   image and font loads, resizes, the start and end of transitions and
   *   animations, and `refreshKey`.
   * - `'live'`: every paint, on an engine that can follow them; `liveFallback`
   *   says what happens on others.
   */
  readonly refresh?: SurfaceRefreshMode
  /**
   * What `refresh="live"` does on an engine that cannot follow every paint
   * (snapDOM).
   * - `'freeze'` (default): draw in the scene, repainting on input and DOM
   *   changes. CSS animations and video do not play.
   * - `'page'`: keep the content on the page, where they do.
   */
  readonly liveFallback?: SurfaceLiveFallback
  /**
   * A new value captures again. Use it for a change the DOM does not show, such
   * as a canvas draw, or under `refresh="manual"`.
   */
  readonly refreshKey?: unknown
  readonly pointerEvents?: 'geometry' | 'content' | 'none'
  /**
   * How pointer input reaches the content. `'auto'` (default) lets the browser
   * hit-test the real element while the Surface is flat, undeformed and
   * unobstructed. Otherwise Munari finds the point on the drawn Surface and
   * sends the event to the content, as `'relay'` always does (decisions.md
   * #39).
   */
  readonly pointerRoute?: 'relay' | 'auto'
  readonly placement?: 'match-dom' | 'manual'
  /**
   * Stacks this Surface among the others on its canvas: a higher value draws
   * later, on top, and pointer input follows. Equal values draw the Surface
   * whose center is farther first, then go in the order the Surfaces
   * registered, with every shadow under every card. The later one lies on top
   * as a whole, so two tilted cards never cut through each other. A Surface
   * that samples the backdrop, such as a glass finish, draws in a later pass,
   * so no value lifts another Surface above it. Non-finite values count as 0.
   * Defaults to `0` (decisions.md #102, #150).
   */
  readonly renderOrder?: number
  /**
   * The mesh's columns and rows, for `deform`. The GPU draws straight lines
   * between vertices, so use more cells where the bend is tight. Each axis is a
   * count of equal cells, or the cuts between cells as fractions of the box
   * side, strictly rising between 0 and 1 from the left and top edges. Defaults
   * to `[1, 1]`.
   */
  readonly segments?: readonly [columns: SurfaceSegmentAxis, rows: SurfaceSegmentAxis]
  readonly pixelSnap?: boolean
  readonly bleed?: number | readonly [number, number]
  readonly shadow?: boolean | SurfaceShadowOptions
  readonly finish?: SurfaceFinish
  /**
   * Light along the content's rounded outline in the scene, from the canvas's
   * `lighting` key: a thin line, a glow inside it and a glow on what is behind.
   * It follows the content's CSS `border-radius` as of the last capture, over
   * the page's own look, a `finish` or your own material. `{}` is the default
   * look. The page copy has no light, so it fades in after the lift and out
   * before the landing.
   *
   * A bent card gets no outer glow. A Surface behind the content needs a
   * `renderOrder` at least 1 lower, or it covers the outer glow. A material that
   * moves its vertices and exposes no vertex stage gets no light.
   */
  readonly edgeLight?: SurfaceEdgeLight
  readonly material?: MaterialManifest<TUniforms>
  readonly uniforms?: NoInfer<TUniforms>
  readonly materialFactory?: GpuMaterialFactory
  readonly onFrame?: (ctx: SurfaceFrameContext<NoInfer<TUniforms>>) => boolean | void
  /** Receives this Surface's capture texture, so another material can sample it. */
  readonly textureRef?: Ref<SurfaceTexture | null>
  /**
   * `false` draws nothing in the scene, and `onFrame` does not run. The page
   * keeps showing the content until another material draws this `textureRef` on
   * the canvas. Defaults to `true`.
   */
  readonly drawInScene?: boolean
  readonly onPresentationChange?: (presentation: SurfaceViewPresentation) => void
  readonly onStatusChange?: (status: SurfaceStatus) => void
  readonly children?: ReactNode
}

// ── helpers ───────────────────────────────────────────────────────────────

/** The capture density a `resolution` asks for: `'auto'` is the exact device scale, as in the root binding (decisions.md #44). */
export function resolveSurfaceScale(resolution: 'auto' | 'max' | number, size: readonly [number, number], devicePixelRatio: number): number {
  if (resolution === 'max') return maxTier(DEFAULT_TIERS, size[0], size[1])
  return clampScale(resolution === 'auto' ? devicePixelRatio : resolution, size[0], size[1])
}

export const IDENTITY_POSE: SurfacePose = {
  x: 0,
  y: 0,
  z: 0,
  rx: 0,
  ry: 0,
  rz: 0,
  sx: 1,
  sy: 1,
  sz: 1,
}

/**
 * The pose that draws a Surface of `size` CSS px exactly over `rect`, a
 * `getBoundingClientRect()` of any element, on the canvas `viewport`
 * describes. `placement="match-dom"` poses a Surface over its own page slot
 * with it. A Surface with no page slot (`exclusive={false}`) or a manual
 * placement passes the rect of the element it stands in for.
 */
export function matchDomPose(rect: DOMRectReadOnly, viewport: Pick<CanvasViewport, 'left' | 'top' | 'width' | 'height'>, size: readonly [number, number]): SurfacePose {
  return {
    x: rect.left - viewport.left + rect.width / 2 - viewport.width / 2,
    y: viewport.height / 2 - (rect.top - viewport.top + rect.height / 2),
    z: 0,
    rx: 0,
    ry: 0,
    rz: 0,
    sx: rect.width / Math.max(1, size[0]),
    sy: rect.height / Math.max(1, size[1]),
    sz: 1,
  }
}

const POSE_AXES = ['x', 'y', 'z', 'rx', 'ry', 'rz', 'sx', 'sy', 'sz'] as const

/** Whether `pose` sits exactly at `page`: the same position, rotation and scale. */
export function coincidesWith(pose: SurfacePose, page: SurfacePose): boolean {
  return POSE_AXES.every((axis) => (pose[axis] ?? IDENTITY_POSE[axis]) === (page[axis] ?? IDENTITY_POSE[axis]))
}

export function computeBasePose(
  placement: 'match-dom' | 'manual',
  pageRect: DOMRect | null,
  viewport: ViewportState,
  size: readonly [number, number],
): SurfacePose {
  if (placement === 'match-dom' && pageRect && pageRect.width > 0 && pageRect.height > 0) {
    return matchDomPose(pageRect, viewport, size)
  }
  return { ...IDENTITY_POSE }
}

export function buildWorldAndMvp(p: SurfacePose, viewProj: Mat4, worldMat: Mat4, invWorldMat: Mat4): Mat4 {
  mat4FromPositionEulerScale(
    p.x,
    p.y,
    p.z,
    p.rx ?? 0,
    p.ry ?? 0,
    p.rz ?? 0,
    p.sx ?? 1,
    p.sy ?? 1,
    p.sz ?? 1,
    worldMat,
  )
  mat4Invert(worldMat, invWorldMat)
  return mat4Multiply(viewProj, worldMat)
}

export function dockSourceHost(source: DomTextureSource | null, dock: HTMLElement | null): void {
  if (source && dock && source.host.parentElement !== dock) {
    // Obeys platform.md #35 (`insertBefore`, never `moveBefore` for fixed-position capture hosts)
    // while keeping focus, selection, and scroll offsets intact via `insertRetained`.
    insertRetained(source.host, dock)
  }
}

export interface PaintUploadState {
  lastPaint: number
  extraUploads: number
  /** The retouches in the last upload (`SourceRetouches.count`). */
  retouches?: number
  /** The box each paint holds inside its store, when it is not the whole store (decisions.md #124). */
  contentBoxes?: ContentBoxHistory | null
}

/**
 * Uploads the source's newest paint, and that paint again one frame later
 * when the source's draw can trail its paint (decisions.md #60). Returns
 * whether a new paint was uploaded. Each upload carries its paint's read
 * time (decisions.md #66).
 */
export function uploadNewPaint(src: DomTextureSource, tex: GpuSurfaceTexture, refs: PaintUploadState, mips: boolean): boolean {
  const paint = src.currentPaint()
  const retouches = src.retouches?.count()
  if (src.painted() && src.paintCount() !== refs.lastPaint) {
    refs.lastPaint = src.paintCount()
    refs.extraUploads = src.drawTrailsPaint ? 1 : 0
    refs.retouches = retouches
    if (paint) tex.syncUpload(src, paint.frame.generation, paint.read, paint.readAt, mips, refs.contentBoxes?.at(paint.read))
    return true
  }
  // A store re-cut since its paint waits for the paint of the new cut.
  const holdsPaint = paint?.storeSize[0] === src.canvas.width && paint.storeSize[1] === src.canvas.height
  const retouched = src.painted() && holdsPaint && retouches !== refs.retouches
  if (refs.extraUploads > 0 || retouched) {
    refs.extraUploads = Math.max(0, refs.extraUploads - 1)
    refs.retouches = retouches
    if (paint) tex.syncUpload(src, paint.frame.generation, paint.read, paint.readAt, mips, refs.contentBoxes?.at(paint.read))
  }
  return false
}

/** Whether a store uploads with mipmaps: when its density is pinned, or when it is half the screen's or less. */
export const storeUploadsMips = (resolution: 'auto' | 'max' | number, scale: number) => resolution !== 'auto' || scale <= 0.5

/** Uploads a new paint and remeasures the chrome after it; returns whether the chrome changed. */
export function syncUploadIfNeeded(
  src: DomTextureSource,
  tex: GpuSurfaceTexture,
  resolution: 'auto' | 'max' | number,
  chromeEl: HTMLElement | null,
  refs: PaintUploadState & { chrome: SurfaceChrome },
): boolean {
  if (!uploadNewPaint(src, tex, refs, storeUploadsMips(resolution, src.scale()))) return false
  const nextChrome = measureSurfaceChrome(chromeEl ?? src.element, refs.chrome)
  if (chromeEquals(refs.chrome, nextChrome)) return false
  refs.chrome = nextChrome
  return true
}

export function isManifestMaterial<T>(mat: GpuMaterial | null): mat is ManifestMaterial<T> {
  return Boolean(mat && 'setUniforms' in mat)
}

export { useIsoLayoutEffect }

const noopSubscribe = () => () => {}
const isClientSnapshot = () => 'document' in globalThis
const isServerSnapshot = () => false

/** SSR + hydration-safe capture root: null during SSR and hydration, synchronous on CSR mount. */
export function useCaptureRoot(): HTMLDivElement | null {
  return useClientElement(makeCaptureRoot)
}

/** `useCaptureRoot` for a Surface: the root carries the marker both bindings put on a Surface's source root. */
export function useSurfaceSourceRoot(): HTMLDivElement | null {
  return useClientElement(makeSurfaceSourceRoot)
}

function useClientElement(make: () => HTMLDivElement): HTMLDivElement | null {
  const ready = useSyncExternalStore(noopSubscribe, isClientSnapshot, isServerSnapshot)
  return useMemo(() => (ready ? make() : null), [ready, make])
}

function makeSurfaceSourceRoot(): HTMLDivElement {
  return markSourceRoot(makeCaptureRoot())
}

/** Resolves live capture intent (`refresh`, `liveFallback`) + viewport proximity residency. */
export function useSurfaceResidency(
  host: GpuHost,
  inScene: boolean,
  exclusive: boolean,
  placement: 'match-dom' | 'manual',
  placeEl: HTMLElement | null,
  refresh: SurfaceRefreshMode,
  liveFallback: SurfaceLiveFallback,
  observeStatus: boolean,
) {
  const followsLive = captureEngine().honorsSurfaceLive
  const effectiveLive = refresh === 'live' && followsLive
  const subscribeRendererStatus = useCallback(
    (cb: () => void) => hostInternals.get(host)?.subscribeRendererStatus(cb) ?? noopSubscribe(),
    [host],
  )
  const rendererStatus = useSyncExternalStore<GpuRendererStatus>(
    subscribeRendererStatus,
    () => {
      const status = hostInternals.get(host)?.rendererStatus ?? 'canvas-missing'
      return observeStatus ? status : rendererFallback(status) ?? 'preparing'
    },
    () => 'preparing',
  )
  const rendererRefusal = rendererFallback(rendererStatus)
  const keepsLiveOnPage = refresh === 'live' && liveFallback === 'page' && !followsLive
  const wantInScene = inScene && !rendererRefusal && !keepsLiveOnPage
  const enabled = wantInScene && exclusive && placement === 'match-dom'
  const [near, setNear] = useState<boolean | null>(enabled ? null : true)
  useIsoLayoutEffect(() => {
    if (!enabled) {
      setNear(true)
      return
    }
    if (!placeEl) {
      setNear(null)
      return
    }
    const internal = hostInternals.get(host)
    if (!internal) {
      setNear(true)
      return
    }
    return internal.observeProximity(placeEl, setNear)
  }, [host, enabled, placeEl])
  const residencyReason: SurfaceStatusCode = rendererRefusal ?? (
    keepsLiveOnPage ? 'live-fallback' : enabled && near === false ? 'offscreen' :
      rendererStatus === 'canvas-missing' ? 'canvas-missing' : 'preparing'
  )
  return { effectiveLive, activeInScene: wantInScene && (!enabled || near === true), residencyReason }
}

export function makeCaptureRoot(): HTMLDivElement {
  const el = document.createElement('div')
  el.className = 'ui-root'
  el.addEventListener(
    'gotpointercapture',
    (e) => {
      if (e.target instanceof Element) e.target.releasePointerCapture?.(e.pointerId)
    },
    true,
  )
  return el
}

export function buildSurfaceSlotStyle(
  size: readonly [number, number] | undefined,
  body: SurfaceBody,
): CSSProperties & Record<string, string | number | undefined> {
  return {
    width: size ? size[0] : undefined,
    height: size ? size[1] : undefined,
    position: 'relative',
    ...pageSlotStyle(body),
  }
}

export function liveRootStyle(size: readonly [number, number] | undefined) {
  return { width: size ? size[0] : undefined, height: size ? size[1] : undefined }
}
