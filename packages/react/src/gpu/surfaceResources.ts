// Surface resources — renderer slots, demand claims, and deferred disposal.

import { EMPTY_CHROME, HELD_HIT_ATTRIBUTE, setSurfaceHeld, type SurfaceChrome } from '@munari/core'
import type { CopiedNameHold } from '../primitives/copiedNameHold'
import type { ContentPress } from '../primitives/surface/surfaceContentPress'
import { surfaceElementOf } from '../primitives/surface/surfaceElementParts'
import type { MaterialManifest } from './manifest'
import type { RunningEffects } from './surfaceEffects'
import type { ShadowApart } from './surfaceShadowApart'
import type { SurfacePad } from './surfacePadDraw'
import type { GpuGeometry, GpuMaterial, GpuMaterialFactory, GpuSurfaceTexture } from './webgpu'
import type { SurfaceMaterialPresentation, SurfaceMaterialSlot } from './surfaceMaterialSlot'
import type { VideoPreparation } from './surfaceVideoSnapshot'
import type { DirectMediaSource } from './directMediaSource'
import type { PlaneShape, SurfaceSegmentAxis } from './surfacePlane'
import type { PaintUploadState } from './surfaceDom'

export type PlaneGeometryParameters = readonly [
  width: number, height: number, columns: SurfaceSegmentAxis, rows: SurfaceSegmentAxis, apronX: number, apronY: number,
]

/** A paint the scene waits for: its read, and on a source whose draw trails its paint, the frame that commits it (decisions.md #60). */
export interface AwaitedCapture {
  readonly read: number
  nativeFrame?: 'counting' | 'ready'
}

export interface SurfaceGpuState<TUniforms> {
  tex: GpuSurfaceTexture | null
  geo: GpuGeometry | null
  geometryParameters: PlaneGeometryParameters | null
  readonly planeShape: PlaneShape
  materialSlot: SurfaceMaterialSlot | null
  /**
   * The material selection whose ready material read a vertex attribute the scene's `onFrame` left unset. While it is
   * still the selection, the Surface refuses with 'material-attributes-missing' (decisions.md #137).
   */
  attributesMissing: SurfaceMaterialSlot | null
  uploadedMaterial: SurfaceMaterialPresentation | null
  bodyCapture: AwaitedCapture | null
  /**
   * The paint a pad change waits for: the source's first read after the
   * store moved to that pad, for chrome measured then. The scene keeps its
   * previous paint until it lands (decisions.md #97).
   */
  padCapture: (AwaitedCapture & { readonly chrome: SurfaceChrome }) | null
  /**
   * The pad a shrink moves the store to, and the first read that shows the
   * shrunk chrome: the store moves once a paint from that read has uploaded
   * (decisions.md #97).
   */
  padShrink: { readonly pad: number; readonly read: number } | null
  /** Whether this lift's last draw bound a placeholder for a texture it samples; null before its first draw. */
  samplesPending: boolean | null
  /** Since when each frame has found the plane without its directions, on the host's frame clock; null once one finds them. */
  normalsPendingSinceMs: number | null
  /** The effects the Surface draws, by kind and in the list's order. One is missing until its code loads. */
  readonly effects: RunningEffects
  /** Since when the scene has asked for each material that an effect was not ready for, on the host's frame clock. */
  heldSince: WeakMap<GpuMaterial, number>
  /** The root's CSS shadow captured apart from its outline (`fadeCssShadow`, decisions.md #103). */
  shadowApart: ShadowApart | null
  /** The last scene draw weighed the CSS shadow below 1 (`fadeCssShadow`, decisions.md #103). */
  cssShadowFading: boolean
  /** The draw that shows the pad under a material that draws the box alone (decisions.md #97). */
  padDraw: SurfacePad | null
  manifestCache: { material: MaterialManifest<TUniforms>; factory: GpuMaterialFactory } | null
  /** The read time of the upload this lift's last scene draw sampled; null before its first draw (decisions.md #66). */
  shownReadAt: number | null
  readonly upload: PaintUploadState & { chrome: SurfaceChrome }
}

export interface SurfaceHoldState {
  captureSnapshot: HTMLElement | null
  /** The page node the hold hid while the scene draws in its place. */
  heldPage: HTMLElement | null
  /** The copy that stands in for `heldPage` while it is hidden (SurfaceCopyState.standIn). */
  heldStandIn: HTMLElement | null
  heldMotion: Animation[]
  /** Presses on the content while the scene holds it, which keep a landing waiting (decisions.md #133). */
  contentPress: { readonly root: HTMLElement; readonly watch: ContentPress } | null
  /** The page's rules that style the lifting copy by id or name; null while the Surface makes no such copy. */
  names: CopiedNameHold | null
  video: VideoPreparation | null
  directMedia: DirectMediaSource | null
  directMediaPending: boolean
  savedVideoStyle: {
    readonly element: HTMLElement
    readonly hitNode: HTMLElement | null
    readonly opacity: string
    readonly pointerEvents: string
    readonly hadHeldAttr: boolean
    readonly hadHeldHitAttr: boolean
  } | null
}

export function createSurfaceHoldState(): SurfaceHoldState {
  return {
    captureSnapshot: null,
    heldPage: null,
    heldStandIn: null,
    heldMotion: [],
    contentPress: null,
    names: null,
    video: null,
    directMedia: null,
    directMediaPending: false,
    savedVideoStyle: null,
  }
}

/** Restores inline opacity/pointer-events and hold markers saved while hiding a direct-media `<video>`. */
export function restoreVideoStyle(state: SurfaceHoldState): void {
  const saved = state.savedVideoStyle
  if (!saved) return
  state.savedVideoStyle = null
  saved.element.style.opacity = saved.opacity
  saved.element.style.pointerEvents = saved.pointerEvents
  if (!saved.hadHeldAttr) saved.element.removeAttribute('data-munari-held')
  if (saved.hitNode && !saved.hadHeldHitAttr) saved.hitNode.removeAttribute(HELD_HIT_ATTRIBUTE)
}

/** Gives the page back the node the hold hid, if any, and the box of the Surface element around it. */
export function releaseHeldPage(state: SurfaceHoldState, keepVideoStyle = false): void {
  setHeldStandIn(state, null)
  if (!keepVideoStyle) restoreVideoStyle(state)
  const page = state.heldPage
  if (!page) return
  state.heldPage = null
  setSurfaceHeld(page, surfaceElementOf(page), state, false)
}

/**
 * Makes `standIn` the copy that selection and find-in-page reach while the
 * hold hides the node it copies, and puts the copy before it out of their
 * reach again; null puts it out of reach.
 */
export function setHeldStandIn(state: SurfaceHoldState, standIn: HTMLElement | null): void {
  if (state.heldStandIn === standIn) return
  if (state.heldStandIn) state.heldStandIn.inert = true
  state.heldStandIn = standIn
  if (standIn) standIn.inert = false
}

export function createSurfaceGpuState<TUniforms>(): SurfaceGpuState<TUniforms> {
  return {
    tex: null,
    geo: null,
    geometryParameters: null,
    planeShape: { place: null, extra: new Map() },
    materialSlot: null,
    attributesMissing: null,
    uploadedMaterial: null,
    bodyCapture: null,
    padCapture: null,
    padShrink: null,
    samplesPending: null,
    normalsPendingSinceMs: null,
    effects: new Map(),
    heldSince: new WeakMap(),
    shadowApart: null,
    cssShadowFading: false,
    padDraw: null,
    manifestCache: null,
    shownReadAt: null,
    upload: { lastPaint: -1, extraUploads: 0, contentBoxes: null, chrome: EMPTY_CHROME },
  }
}
