// Canvas host interface contracts — separated from `surfaceHostRegistry.ts`
// to keep the registry implementation compact under the file-size threshold.

import type { ReactElement, ReactNode } from 'react'
import type { Camera, Object3D, RenderTarget } from 'three'
import type { CanvasViewport } from './canvasViewport'
import type { MeshLanding } from './surfaceMeshLanding'
import type { SurfacePartPublication } from './surfaceSourceRuntime'
import type { SurfaceRefusalCode } from './surfaceStatus'

/**
 * A Surface that asks for the canvas while parts of it have no mounted presenter,
 * such as one whose presenter sits in a suspended subtree. Each such part still
 * shows its page copy and will lift, so the landing pass keeps every Surface below
 * from drawing over it (decisions.md #122).
 */
export interface SurfacePageHold {
  /** The Surface; it lands with its presenters as one group. */
  readonly surface: object
  /** Its parts that no presenter covers yet, read on each canvas draw. */
  readonly parts: () => readonly SurfacePartPublication[]
}

/** A `SurfaceCanvas`'s name. A page with one canvas needs none. */
export type SurfaceCanvasId = string

/** One Canvas-declared source waiting for a react-dom portal to fill it. */
export interface SurfaceSourceEntry {
  readonly key: string
  /** The parked element the portal renders into. */
  readonly container: HTMLElement
  readonly content: ReactNode
}

/** One page-declared scene presentation waiting for the R3F reconciler. */
export interface SurfacePresenterEntry {
  readonly key: string
  readonly element: ReactElement
}

export type RasterListener = (scene: Object3D, camera: Camera, target: RenderTarget | null) => (() => void) | null

/**
 * What the host can do once its renderer exists. Installed by the bridge
 * component inside the Canvas and cleared on unmount, so every method here
 * is called through a null check — a registration can outlive a renderer.
 */
export interface SurfaceHostRuntime {
  /** Null for a runtime that draws to no canvas. */
  readonly canvas: HTMLCanvasElement | null
  invalidate(): void
  /** A page box moved against the canvas. Asks for a frame, or for one once the canvas is back in the window. */
  placeChanged(): void
  /** The canvas's client rect as it stands now, its pixel ratio and its camera's calibrated distance. */
  viewport(): CanvasViewport | null
  /** Promote to a continuous loop, or restore the caller's idle mode. */
  setBusy(busy: boolean): void
}

export interface SurfaceHost {
  readonly id: SurfaceCanvasId | undefined
  runtime: SurfaceHostRuntime | null
  setRuntime(runtime: SurfaceHostRuntime | null): void
  subscribeRuntime(listener: () => void): () => void
  mounted(): boolean
  available(): boolean
  unavailableReason(): SurfaceRefusalCode | null
  setUnavailableReason(reason: SurfaceRefusalCode | null): void
  setRendererLost(lost: boolean): void
  /** Whether the canvas's renderer was lost and no replacement has mounted. */
  rendererLost(): boolean
  notifyLifecycle(): void
  registerSource(entry: SurfaceSourceEntry): () => void
  sources(): readonly SurfaceSourceEntry[]
  subscribeSources(listener: () => void): () => void
  registerPresenter(entry: SurfacePresenterEntry): () => void
  presenters(): readonly SurfacePresenterEntry[]
  subscribePresenters(listener: () => void): () => void
  /**
   * Advance one registered Surface per renderer frame.
   *
   * Every source's capture and every handoff's protocol run from ONE
   * `useFrame` inside the Canvas rather than one per Surface. Thirty-three
   * resident panels would otherwise install thirty-three frame callbacks
   * whose only job is to ask a counter whether it moved.
   */
  registerTick(tick: (dtMs: number) => void): () => void
  ticks(): readonly ((dtMs: number) => void)[]
  registerBeforeDraw(listener: (scene: Object3D, camera: Camera, target: RenderTarget | null) => void): () => void
  registerRaster(listener: RasterListener): () => void
  hasRaster(): boolean
  prepareRaster(scene: Object3D, camera: Camera, target: RenderTarget | null): () => void
  hasBeforeDraw(): boolean
  beforeDraw(scene: Object3D, camera: Camera, target?: RenderTarget | null): void
  /**
   * Announce a presenter's mesh, for the pointer gate.
   *
   * The gate raycasts against exactly these objects and nothing else, so a
   * full-page Canvas is clear everywhere a Surface is not. Registered by the
   * presenter rather than found by traversal because unrelated scene objects are
   * not Munari's to speak for.
   */
  registerObject(object: Object3D): () => void
  objects(): readonly Object3D[]
  /** Enter a presenter in the landing law each canvas draw runs (surfaceMeshLanding.ts). */
  registerLanding(landing: MeshLanding): () => void
  landings(): readonly MeshLanding[]
  /** Enter a Surface's parts that have no mounted presenter in the same pass. */
  registerPageHold(hold: SurfacePageHold): () => void
  pageHolds(): readonly SurfacePageHold[]
  /** Enter a mesh that stands on its page box. `moved` says, once for each move, that the box moved against the canvas. */
  registerPlaced(moved: () => boolean): () => void
  /** Whether any entered mesh's page box moved. Asks every one, so each has given its answer. */
  placedMoved(): boolean
  /** Request continuous frames until the returned release is called. */
  claimWork(): () => void
  /** Live claims — the count the busy decision is made from. */
  workClaims(): number
  invalidate(): void
  /**
   * A presenter wrote color into an off-screen target this frame, so its
   * own post-draw callback is not a presentation boundary. `close` runs at
   * the frame tail if — and only if — the frame reached the screen.
   */
  deferPresentation(target: RenderTarget, close: () => void): void
  /** Deferred presenters waiting on this frame's tail. */
  deferredPresentations(): number
  /** A qualified output draw includes these targets. Other targets stay pending. */
  closeFrameTail(targets: readonly RenderTarget[]): void
  /** A color clear removes this target's previously deferred draw evidence. */
  discardTargetPresentations(target: RenderTarget): void
  /**
   * A frame ended without ever reaching the screen. Whatever deferred
   * during it is discarded and stays unproven until a frame that does.
   */
  discardFrameTail(): void
}
