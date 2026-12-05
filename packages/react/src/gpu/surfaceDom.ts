// WebGPU Surface DOM helpers & shared types — lazy finish loader, capture
// reparenting, `--munari-body` mirroring, pose mapping, and upload sync.
//
// The law: HTML stays alive in React's tree (native inputs, focus, selection,
// ARIA). Finish shading (`./finishLookup`) loads dynamically on first finish
// mount so non-finish pages pay zero shader weight (`decisions.md #79`).
//
// Ownership: pure DOM/pose helpers & public Surface prop types live here;
// `Surface.tsx` owns React state, lifecycles, and host registration.

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import {
  DEFAULT_TIERS,
  captureEngine,
  chromeEquals,
  clampScale,
  clampTiers,
  maxTier,
  measureSurfaceChrome,
  pagePixelPhase,
  pixelGridSnap,
  seedTier,
  type CrossingPhase,
  type DomTextureSource,
  type PixelGridSnap,
  type SurfaceChrome,
} from '@munari/core'
import type { PageTarget } from '../primitives/pageTarget'
import { insertRetained } from '../primitives/retainedMove'
import type { SurfaceFinish } from '../primitives/surface/surfaceFinish'
import type { SurfaceLiveFallback } from '../primitives/surface/surfaceSupport'
import type { ManifestMaterial, MaterialManifest } from './manifest'
import type { SurfaceShadowOptions } from './surfaceShadow'
import type { SurfaceStatus, SurfaceStatusCode } from './surfaceStatus'
import {
  mat4FromPositionEulerScale,
  mat4Invert,
  mat4Multiply,
  type Mat4,
} from './math'
import type {
  DeformedPoint,
  GpuGeometry,
  GpuMaterial,
  GpuMaterialFactory,
  GpuSurfaceTexture,
} from './webgpu'
import { hostInternals, rendererFallback, type GpuHost, type GpuRendererStatus, type ViewportState } from './host'
import { useIsoLayoutEffect } from '../primitives/useIsoLayoutEffect'

// ── lazy finish module loader ─────────────────────────────────────────────

export type FinishModule = typeof import('./finishLookup')

type FinishModuleState = FinishModule | 'unavailable' | null
let finishModule: FinishModuleState = null
let finishLoadPromise: Promise<void> | null = null
const finishListeners = new Set<() => void>()

function publishFinishModule(state: FinishModuleState): void {
  finishModule = state
  for (const listener of [...finishListeners]) listener()
}

function loadFinishModule(): void {
  if (finishModule === 'unavailable') publishFinishModule(null)
  finishLoadPromise ??= import('./finishLookup').then(
    (mod) => {
      publishFinishModule(mod)
    },
    (error) => {
      finishLoadPromise = null
      publishFinishModule('unavailable')
      if (process.env.NODE_ENV !== 'production') {
        console.error('[munari/gpu] failed to load finish shader module.', error)
      }
    },
  )
}

function subscribeFinishModule(listener: () => void): () => void {
  finishListeners.add(listener)
  return () => finishListeners.delete(listener)
}

export function useFinishModule(needed: boolean): FinishModuleState {
  useEffect(() => {
    if (needed && (!finishModule || finishModule === 'unavailable')) loadFinishModule()
  }, [needed])
  const mod = useSyncExternalStore(subscribeFinishModule, () => finishModule, () => null)
  return needed ? mod : null
}

// ── lazy shadow module loader ─────────────────────────────────────────────

export type ShadowModule = typeof import('./surfaceShadow')

let shadowModule: ShadowModule | null = null
let shadowLoadPromise: Promise<void> | null = null
const shadowListeners = new Set<() => void>()

function loadShadowModule(): void {
  shadowLoadPromise ??= import('./surfaceShadow').then(
    (mod) => {
      shadowModule = mod
      for (const listener of [...shadowListeners]) listener()
    },
    (error) => {
      shadowLoadPromise = null
      if (process.env.NODE_ENV !== 'production') {
        console.error('[munari/gpu] failed to load shadow module.', error)
      }
    },
  )
}

function subscribeShadowModule(listener: () => void): () => void {
  shadowListeners.add(listener)
  return () => shadowListeners.delete(listener)
}

export function useShadowModule(needed: boolean): ShadowModule | null {
  useEffect(() => {
    if (needed && !shadowModule) loadShadowModule()
  }, [needed])
  const mod = useSyncExternalStore(subscribeShadowModule, () => shadowModule, () => null)
  return needed ? mod : null
}

function isBleedPair(bleed: number | readonly [number, number]): bleed is readonly [number, number] {
  return Array.isArray(bleed)
}

export function resolveBleed(bleed?: number | readonly [number, number]): readonly [number, number] {
  if (bleed === undefined) return [0, 0]
  if (isBleedPair(bleed)) return [Math.max(0, bleed[0]), Math.max(0, bleed[1])]
  const clamped = Math.max(0, bleed)
  return [clamped, clamped]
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

export interface GpuViewport {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly dpr: number
  readonly cameraZ: number
}

export interface SurfaceFrameContext<TUniforms = never> {
  readonly dtMs: number
  readonly elapsedMs: number
  readonly progress: number
  readonly easedProgress: number
  readonly phase: CrossingPhase
  readonly presentation: 'page' | 'scene' | 'none'
  readonly size: readonly [number, number]
  readonly chrome: SurfaceChrome
  readonly geometry: GpuGeometry
  readonly material: GpuMaterial
  readonly viewport: GpuViewport
  readonly pageRect: DOMRect | null
  readonly basePose: SurfacePose
  readonly pose: SurfacePose
  setPose(pose: SurfacePose): void
  snapPose(x: number, y: number, mag?: number): PixelGridSnap
  deform(place: (x: number, y: number, index: number) => DeformedPoint): void
  setExtraAttribute(slot: number, data: Float32Array<ArrayBuffer>): void
  setUniforms(values: TUniforms): void
  setCustomUniforms(data: Float32Array<ArrayBuffer>): void
}

export type SurfacePresentation = 'page' | 'scene' | 'none'

/** When a WebGPU Surface repaints its retained DOM capture. */
export type SurfaceRefreshMode = 'auto' | 'manual' | 'live'

export interface SurfaceProps<TUniforms = Record<string, never>> {
  readonly canvasId?: string
  readonly inScene?: boolean
  readonly exclusive?: boolean
  /** Moves this Surface's retained DOM node into the layout element holding `target.ref`. */
  readonly target?: PageTarget
  readonly size?: readonly [number, number]
  readonly resolution?: 'auto' | 'max' | number
  /**
   * Capture update policy:
   * - `'auto'` (default): repaints on user input, layout, and DOM mutations inside the Surface (animations stay frozen).
   * - `'manual'`: repaints only on user input inside the Surface or `refreshKey` changes.
   * - `'live'`: follows every compositor paint when the capture engine honors `live`; controlled by `liveFallback` otherwise.
   */
  readonly refresh?: SurfaceRefreshMode
  /**
   * What happens when `refresh="live"` runs on an engine whose `honorsSurfaceLive` is `false` (snapDOM):
   * - `'freeze'` (default): stay in the GPU scene using quiet mutation captures.
   * - `'page'`: stay on native page DOM so animations/videos keep running without reduced-rate capture artifacts.
   */
  readonly liveFallback?: SurfaceLiveFallback
  /** Triggers an immediate capture repaint for DOM-invisible changes or `'manual'` Surfaces. */
  readonly refreshKey?: unknown
  readonly pointerEvents?: 'geometry' | 'content' | 'none'
  /**
   * How pointer input reaches the content. `'auto'`, the default, lets the browser
   * hit-test the real element while the Surface is flat, undeformed and
   * unobstructed, and relays otherwise. `'relay'` always relays (decisions.md #39).
   */
  readonly pointerRoute?: 'relay' | 'auto'
  readonly placement?: 'match-dom' | 'manual'
  readonly segments?: readonly [number, number]
  readonly pixelSnap?: boolean
  readonly bleed?: number | readonly [number, number]
  readonly shadow?: boolean | SurfaceShadowOptions
  readonly finish?: SurfaceFinish
  readonly material?: MaterialManifest<TUniforms>
  readonly uniforms?: NoInfer<TUniforms>
  readonly materialFactory?: GpuMaterialFactory
  readonly onFrame?: (ctx: SurfaceFrameContext<NoInfer<TUniforms>>) => boolean | void
  readonly onPresentationChange?: (presentation: SurfacePresentation) => void
  readonly onStatusChange?: (status: SurfaceStatus) => void
  readonly children?: ReactNode
}

// ── helpers ───────────────────────────────────────────────────────────────

export function resolveInitialScale(resolution: 'auto' | 'max' | number, size: readonly [number, number]): number {
  const ladder = clampTiers(DEFAULT_TIERS, size[0], size[1])
  if (resolution === 'max') return maxTier(DEFAULT_TIERS, size[0], size[1])
  if (resolution === 'auto') return seedTier(ladder, window.devicePixelRatio || 1)
  return clampScale(resolution, size[0], size[1])
}

export function updatePageVisibility(pageEl: HTMLElement | null, hidePage: boolean): void {
  if (!pageEl) return
  pageEl.style.visibility = hidePage ? 'hidden' : ''
  pageEl.inert = hidePage
  if (hidePage) pageEl.setAttribute('aria-hidden', 'true')
  else pageEl.removeAttribute('aria-hidden')
}

export function writeCaptureBodyColor(
  captureRoot: HTMLElement,
  color: string | null,
  shownAsPage: boolean,
  source: Pick<DomTextureSource, 'repaint'> | null,
): boolean {
  const next = color === null ? '' : shownAsPage ? color : 'transparent'
  if (captureRoot.style.getPropertyValue('--munari-body') === next) return false
  if (next === '') captureRoot.style.removeProperty('--munari-body')
  else captureRoot.style.setProperty('--munari-body', next)
  source?.repaint({ immediate: true })
  return true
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

export function matchDomPose(rect: DOMRect, viewport: ViewportState, size: readonly [number, number]): SurfacePose {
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

export function observeElementSize(
  el: HTMLElement,
  onResize: (w: number, h: number) => void,
): () => void {
  const measure = () => {
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) onResize(r.width, r.height)
  }
  measure()
  const ro = new ResizeObserver(measure)
  ro.observe(el)
  return () => ro.disconnect()
}

/**
 * Lay a `match-dom` Surface's capture out at its page slot's pixel phase
 * (`pagePixelPhase`), so its text lands on the device pixels the page's does.
 * A source placed anywhere else has no page pixels to match.
 */
export function syncPagePhase(source: DomTextureSource | null, placement: SurfaceProps['placement'], page: DOMRect | null, dpr: number): void {
  const pageIsMeasured = page !== null && page.width > 0 && page.height > 0
  if (!source || placement !== 'match-dom' || !pageIsMeasured) return
  source.setPhase(...pagePixelPhase(page.left, page.top, dpr))
}

export function snapSurfacePose(
  x: number,
  y: number,
  size: readonly [number, number],
  viewport: ViewportState,
  source: DomTextureSource,
  mag = 1,
): PixelGridSnap {
  return pixelGridSnap({
    x,
    y,
    width: size[0],
    height: size[1],
    mag,
    viewW: viewport.width,
    viewH: viewport.height,
    viewLeft: viewport.left,
    viewTop: viewport.top,
    dpr: viewport.dpr || 1,
    texelsX: source.canvas.width,
    texelsY: source.canvas.height,
  })
}

export function syncUploadIfNeeded(
  src: DomTextureSource,
  tex: GpuSurfaceTexture,
  resolution: 'auto' | 'max' | number,
  liveRoot: HTMLElement | null,
  refs: { lastPaint: number; extraUploads: number; chrome: SurfaceChrome },
): void {
  const count = src.paintCount()
  if (src.painted() && count !== refs.lastPaint) {
    refs.lastPaint = count
    refs.extraUploads = src.drawTrailsPaint ? 1 : 0
    const paint = src.currentPaint()
    if (paint) tex.syncUpload(src, paint.frame.generation, paint.read, resolution !== 'auto' || src.scale() <= 0.5)
    const nextChrome = measureSurfaceChrome(liveRoot ?? src.element)
    if (!chromeEquals(refs.chrome, nextChrome)) refs.chrome = nextChrome
  } else if (refs.extraUploads > 0) {
    refs.extraUploads -= 1
    const paint = src.currentPaint()
    if (paint) tex.syncUpload(src, paint.frame.generation, paint.read, resolution !== 'auto' || src.scale() <= 0.5)
  }
}

export function isManifestMaterial<T>(mat: GpuMaterial | null): mat is ManifestMaterial<T> {
  return Boolean(mat && 'setUniforms' in mat)
}

export function applyPixelSnap(
  pose: SurfacePose,
  enabled: boolean,
  size: readonly [number, number],
  viewport: ViewportState,
  src: DomTextureSource,
): SurfacePose {
  const flat = (pose.rx ?? 0) === 0 && (pose.ry ?? 0) === 0 && (pose.rz ?? 0) === 0
  if (!enabled || !flat) return pose
  const snap = snapSurfacePose(pose.x, pose.y, size, viewport, src)
  return {
    ...pose,
    x: pose.x + snap.dx,
    y: pose.y + snap.dy,
    sx: (pose.sx ?? 1) * snap.sx,
    sy: (pose.sy ?? 1) * snap.sy,
  }
}

export { useIsoLayoutEffect }

const noopSubscribe = () => () => {}
const isClientSnapshot = () => 'document' in globalThis
const isServerSnapshot = () => false

/** SSR + hydration-safe capture root: null during SSR and hydration, synchronous on CSR mount. */
export function useCaptureRoot(): HTMLDivElement | null {
  const ready = useSyncExternalStore(noopSubscribe, isClientSnapshot, isServerSnapshot)
  return useMemo(() => (ready ? makeCaptureRoot() : null), [ready])
}

/** Resolves live capture intent (`refresh`, `liveFallback`) + viewport proximity residency. */
export function useSurfaceResidency(
  host: GpuHost,
  inScene: boolean,
  exclusive: boolean,
  placement: 'match-dom' | 'manual',
  pageEl: HTMLElement | null,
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
    if (!pageEl) {
      setNear(null)
      return
    }
    const internal = hostInternals.get(host)
    if (!internal) {
      setNear(true)
      return
    }
    return internal.observeProximity(pageEl, setNear)
  }, [host, enabled, pageEl])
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
  bodyColor: string | null,
): CSSProperties & Record<string, string | number | undefined> {
  const base: CSSProperties & Record<string, string | number | undefined> = {
    width: size ? size[0] : undefined,
    height: size ? size[1] : undefined,
    position: 'relative',
    // The page paints the slot's text with grayscale antialiasing, as the
    // canvas copy does; without a layer, Chrome on Linux paints it with LCD
    // subpixel antialiasing, and every handoff switched the text's
    // antialiasing (decisions.md #89).
    willChange: 'transform',
  }
  if (bodyColor !== null) base['--munari-body'] = bodyColor
  return base
}

export function liveRootStyle(size: readonly [number, number] | undefined) {
  return { width: size ? size[0] : undefined, height: size ? size[1] : undefined }
}

/** Watch React/DOM mutations and live control/hover events inside `target`. */
export function observeSurfaceMutations(
  target: HTMLElement | null,
  shouldRepaint: () => boolean,
  repaint: () => void,
  onLiveInput?: () => void,
): (() => void) | undefined {
  const Observer = globalThis.MutationObserver
  if (!target || !Observer) return
  const observer = new Observer((records) => {
    // Twin hover/active attributes (`decisions.md #39`) follow pointer routing, not React commits.
    const twinOnly = records.every(
      (r) => r.type === 'attributes' && (r.attributeName === 'data-hover' || r.attributeName === 'data-active'),
    )
    if (!twinOnly && shouldRepaint()) repaint()
  })
  observer.observe(target, { subtree: true, childList: true, attributes: true, characterData: true })
  const onEvent = () => {
    if (shouldRepaint()) onLiveInput?.()
  }
  const events = ['input', 'change', 'pointerover', 'pointerout', 'focusin', 'focusout'] as const
  if (onLiveInput) {
    for (const ev of events) target.addEventListener(ev, onEvent, true)
  }
  return () => {
    observer.disconnect()
    if (onLiveInput) {
      for (const ev of events) target.removeEventListener(ev, onEvent, true)
    }
  }
}
