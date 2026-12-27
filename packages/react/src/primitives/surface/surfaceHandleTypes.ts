// Surface handle public and store interfaces — separated from `surfaceHandle.ts`
// so state/control contracts stay compact and independently inspectable.

import type { SurfacePartId, SurfacePresenterKey } from '@munari/core'
import type { SurfaceRefusalCode, SurfaceStatus } from './surfaceStatus'
import type { SurfacePartPublication } from './surfaceSourceRuntime'

/** Internal renderer-policy states. Public Surface status maps them to page, scene, or null. */
export type SurfacePresentation = 'page' | 'canvas' | 'none'

/** Private motion endpoints; the public wrapper calls canvas "scene". */
export type SurfaceDestination = 'page' | 'canvas'

/** How far the content is from the page (0) to the scene (1). Read it in a frame loop. */
export interface SurfaceProgress {
  /** The progress before easing, 0 to 1. */
  get(): number
  /** The progress along the built-in easing curve. */
  eased(): number
  between(start: number, end: number): number
  pulse(start: number, end: number): number
}

/** What an application can observe without subscribing to frames. */
export interface SurfaceState {
  /** What the application asked for. */
  readonly requested: SurfaceDestination
  /** Which declared presentations currently hold the content. */
  readonly presented: SurfacePresentation
  /**
   * Every declared part has a presenter, and every registered presenter
   * has completed its first eligible draw.
   */
  readonly ready: boolean
  /** A handoff is under way in either direction. */
  readonly isChanging: boolean
  /** This browser can capture DOM into a texture at all. */
  readonly supported: boolean
}

export interface SurfaceHandle {
  readonly progress: SurfaceProgress
}

// Callbacks are `SurfaceCallbacks` rather than a bag of optional functions
// so the store has one named type to hold, and so replacing them is one
// assignment — the latest-callback rule is that the newest set runs without
// resetting anything else about the handle.
export interface SurfaceCallbacks {
  onPresentationChange?: (presentation: SurfacePresentation) => void
  onMotionComplete?: (destination: SurfaceDestination) => void
  onFreezeChange?: (frozen: boolean) => void
  onReady?: () => void
  onError?: (error: Error) => void
}

/**
 * The controlled half of a Surface — everything `<Surface>` owns and a
 * handle deliberately does not. One declaration writes all of it.
 */
export interface SurfaceControls extends SurfaceCallbacks {
  /** Where this Surface's declared presentations should render. */
  renderIn?: SurfaceDestination
}

/** What a driver is told about the frame it is answering for. */
export interface SurfaceDriverFrame {
  /** Ms this frame advances the canvas clock: the time since the previous frame, up to 100 ms, and at most 33.3 ms on the first frame after the canvas was idle (decisions.md #114). */
  readonly dtMs: number
  /** The ramp as the protocol currently holds it, 0 at the page, 1 airborne. */
  readonly progress: number
  /** Where the crossing is trying to get to. */
  readonly target: SurfaceDestination
}

/** A scene's answer for one frame: the ramp it wants, 0..1. */
export type SurfaceDriverStep = (frame: SurfaceDriverFrame) => number

/**
 * The private half of a handle. Presenters, source hosts, and the Canvas
 * host all reach the handle through this; the public `SurfaceHandle` is
 * deliberately just `progress`, so nothing a consumer holds can drive the
 * protocol behind the components' backs.
 */
export interface SurfaceStore {
  readonly handle: SurfaceHandle
  readonly name: string | undefined
  /** Claim the identity. `false` is the duplicate-controller fault. */
  acquire(token: number): boolean
  release(token: number): void
  /** The live lifetime. Registrations and receipts carry it. */
  epoch(): number
  hasController(): boolean
  setCallbacks(next: SurfaceCallbacks): void
  request(presentation: SurfaceDestination): void
  registerPresenter(key: SurfacePresenterKey): () => void
  /**
   * Is the presenter's mesh outside the camera frustum, so Three skips its
   * draws? `preparationWait` does not name evidence that only an out-of-view
   * presenter owes.
   */
  setPresenterInView(key: SurfacePresenterKey, inView: boolean): void
  /** Does the presenter's material fail to build? While one does, the status reports 'material-unavailable'. */
  setPresenterMaterialFailed(key: SurfacePresenterKey, failed: boolean): void
  /**
   * Declare a part id in the expected set; the return forgets it. The
   * all-or-none gates read this ledger — a declared part with no presenter
   * holds the handoff (decisions.md #37).
   */
  expectPart(id: SurfacePartId): () => void
  /** A presenter arrived covering a part; the return withdraws it. */
  registerPartPresenter(id: SurfacePartId): () => void
  /** The declared parts no presenter covers yet, such as one whose presenter is suspended. */
  partsAwaitingPresenter(): readonly SurfacePartId[]
  /**
   * Stage one: one presenter completed an eligible draw of uploaded pixels.
   * A write-free warm-up qualifies — it compiled the program and sampled the
   * texture, which is what the lift gate is asking about. The receipt carries
   * both stamps it was earned under and is refused if either has moved on.
   */
  prove(key: SurfacePresenterKey, lifetime: number, epoch: number, part?: SurfacePartId, sampled?: readonly SurfacePartId[]): void
  /**
   * Stage two: one presenter wrote color where it will be composited. The
   * page copy is released the moment every presenter has, synchronously,
   * inside the post-draw callback and before the browser composites.
   */
  present(key: SurfacePresenterKey, epoch: number): void
  /**
   * May the canvas write color this frame? The crossing's answer, and the
   * one a presenter's draw is gated on. It turns BEFORE the page lets go:
   * the draw it authorizes is what releases the page, so reading the page's
   * side here would be a deadlock — the mesh waiting for a release that its
   * own draw has to cause.
   */
  canvasPresents(): boolean
  /** Is the page copy currently the policy-visible presentation? */
  pagePresents(): boolean
  /**
   * May the canvas HEAR the pointer this frame? Input follows the eye
   * (crossingPointer): during 'lifting' the mesh is registered and drawing
   * warm, but the page copy is the one on screen, so it is the one a click
   * must reach. A presenter reads this in its raycast — an intersection
   * declined there is one r3f never counts, so neither the pointer gate nor
   * the relay ever hears about content that is not the presented copy.
   */
  canvasHearsPointer(): boolean
  /** Does the page copy still hold the pixels? Read from a frame, not a render. */
  holdsPage(): boolean
  /**
   * The page hold changing hands. Fired synchronously from the draw or the
   * frame that moved it, because a React commit lands a frame later and the
   * whole point of the two stages is that no frame passes with the content
   * in nobody's hands.
   */
  subscribeHold(listener: () => void): () => void
  /**
   * Is the content frozen for a canvas? True on exactly the frames the
   * library holds its CSS animations, so a consumer clock stopped on this
   * edge agrees with them (decisions.md #67).
   */
  isFrozen(): boolean
  subscribeFreeze(listener: () => void): () => void
  /** Replacing this part resets readiness; other parts keep their capture requirements. */
  replaceSource(id: SurfacePartId): void
  readinessLifetime(): number
  /**
   * Hand the ramp to a scene. The driver answers a ramp per frame; the
   * phase machine and the lift gate are unchanged, so a driver decides how
   * the excursion moves and never whether the page may let go. `null`
   * gives the ramp back to the built-in step.
   */
  drive(step: SurfaceDriverStep | null): void
  /** The accepted raw motion value for a scene that owns the driver. */
  motionProgress(): number
  /**
   * Keep a landing from handing the content back to the page while `pressing`
   * answers true (decisions.md #133). Returns the release.
   */
  holdLanding(pressing: () => boolean): () => void
  /**
   * Advance the protocol one renderer frame. While `landingHeld`, the landing law
   * withheld the Surface's color draw on the last canvas draw, so a Surface in 'gl'
   * keeps its ramp and its first color draw lines up with its page copy
   * (decisions.md #111).
   */
  tick(dtMs: number, landingHeld?: boolean): void
  /** Private canvas presence, including the return linger. */
  canvasMounted(): boolean
  /** Private frame-work predicate for the shared Canvas scheduler. */
  hasProtocolWork(): boolean
  subscribeWork(listener: () => void): () => void
  refresh(): void
  subscribeRefresh(listener: () => void): () => void
  /** Why the renderer is unavailable: a refusal, 'canvas-missing' while no canvas is mounted, or null while it starts. */
  setRendererAvailable(available: boolean, unavailable?: SurfaceRefusalCode | 'canvas-missing' | null): void
  canBorrowLiveNode(): boolean
  /** Moving the live node into the host replaces the copy a recovery draw proved. */
  captureLiveNode(id: SurfacePartId): void
  canPrepareCanvas(): boolean
  /** The evidence a development warning names, or null when nothing the author controls is missing. */
  preparationWait(): string | null
  /**
   * Does every presenter that owes evidence have its mesh outside the camera
   * frustum? Three skips the draw callbacks of such a mesh, so it earns no
   * receipt until a camera brings it into view. Waiting for that is the
   * scene's choice, not an omission (decisions.md #42, #82).
   */
  awaitsView(): boolean
  subscribePresence(listener: () => void): () => void
  /** A direct declaration, separate from a mounted presenter. */
  declarePresentation(presentation: SurfaceDestination): () => void
  /** A manual mesh requires an advanced presenter for this part. */
  expectManualPresenter(part: SurfacePartId): () => void
  /** The advanced presenter covering a manual mesh part. */
  registerManualPresenter(part: SurfacePartId): () => void
  /** Report a requested presentation that has no matching declaration. */
  validatePresentation(includeCanvas?: boolean): void
  /** Publish a source; cleanup releases only this publication. */
  publishPart(id: SurfacePartId, value: SurfacePartPublication): () => void
  part(id: SurfacePartId): SurfacePartPublication | null
  parts(): readonly SurfacePartPublication[]
  subscribeParts(listener: () => void): () => void
  getState(): SurfaceState
  /** Author intent is separate from a capability-filtered protocol request. */
  setAuthorIntent(owner: symbol, requestedInScene: boolean, reason: SurfaceRefusalCode | null): void
  clearAuthorIntent(owner: symbol): void
  authorRequestedInScene(): boolean
  getStatus(): SurfaceStatus
  subscribe(listener: () => void): () => void
  reportError(error: Error): void
}
