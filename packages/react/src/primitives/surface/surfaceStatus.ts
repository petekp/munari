// Surface status — the one observation both bindings report: what the author
// asked for, what the reader sees, and why a Surface asked into the scene is
// not showing there.
//
// The law: `supported` is false exactly when `reason` names a refusal, a
// state the author has to change before the Surface can reach the scene.
// `waitingFor` names a wait only while a supported Surface asked into the
// scene still shows its page; it reaches the scene with no change from the
// author. A refusal outranks any wait. `copyBehind` says the scene draws a
// copy of an element older than the element; it is false under a refusal,
// and a Surface that draws its own content never draws such a copy.
//
// The fault: the root and /gpu entries exported different types under the
// name `SurfaceStatus`. Root reported `reason` as an English sentence and
// /gpu as `{ code }`. /gpu mixed waits such as 'preparing' into `reason`,
// so each caller filtered them back out, and it reported `presentation:
// 'none'` where root reported `null` (review G4, 2026-12-11).
//
// Ownership: each binding gathers its own observation and builds the status
// with `surfaceStatus`. `surfaceStatusMessages.ts` holds the optional English.

/** What the reader sees: the page copy, the scene, or neither (a scene-only Surface not drawn). */
export type SurfaceViewPresentation = 'page' | 'scene' | null
export type SurfaceViewDestination = 'page' | 'scene'

/** A state the author has to change before the Surface can reach the scene. */
export type SurfaceRefusalCode =
  | 'capture-unavailable'
  | 'adapter-unavailable'
  | 'renderer-unavailable'
  | 'software-rendering'
  | 'material-unavailable'
  | 'material-attributes-missing'
  | 'live-fallback'
  | 'form-explicit-association'
  | 'form-owner-outside'
  | 'form-unowned-radio'
  | 'unsupported-content'
  | 'video-unsupported'
  | 'video-capture-engine'
  | 'video-move-unavailable'
  | 'video-controls'
  | 'video-captions'
  | 'video-encrypted'
  | 'video-source-unavailable'
  | 'video-cross-origin'
  | 'video-frame-unavailable'
  | 'video-preparation-unavailable'
  | 'table-part'
  | 'counter-outside'
  | 'content-too-large'
  | 'no-single-box'
  | 'placement-scroll'
  | 'placement-transform'
  | 'placement-effect'

/** Why a supported Surface asked into the scene still shows its page. */
export type SurfaceWaitCode = 'canvas-missing' | 'offscreen' | 'preparing'
export type SurfaceStatusCode = SurfaceRefusalCode | SurfaceWaitCode

interface SurfaceStatusFacts {
  readonly requestedInScene: boolean
  readonly presentation: SurfaceViewPresentation
  readonly sceneReady: boolean
  readonly isTransitioning: boolean
  /**
   * The capture engine in use: `'html-in-canvas'` unless the app installed
   * another one, and `null` when the installed engine cannot run here
   * (`reason` is then `'capture-unavailable'`). Here so a demo can badge
   * which machinery is running and documentation can attach limits to a
   * name: the engines are not supersets of each other, and a consumer
   * comparing them has no other way to tell which answered.
   */
  readonly engine: string | null
  /**
   * True while the scene draws a copy of an element that is older than the
   * element, because the element changed before a newer copy finished. The
   * scene keeps the last finished copy, and the next finished copy clears it.
   * Only an ElementSurface draws a copy of an element.
   */
  readonly copyBehind: boolean
}

export type SurfaceStatus = SurfaceStatusFacts & (
  | { readonly supported: true; readonly reason: null; readonly waitingFor: SurfaceWaitCode | null }
  | { readonly supported: false; readonly reason: SurfaceRefusalCode; readonly waitingFor: null }
)

export interface SurfaceStatusObservation extends SurfaceStatusFacts {
  readonly refusal: SurfaceRefusalCode | null
  /** The wait to name when the Surface is asked into the scene and not there; 'preparing' when null. */
  readonly wait: SurfaceWaitCode | null
}

const waitCodes: ReadonlySet<SurfaceStatusCode> = new Set<SurfaceWaitCode>(['canvas-missing', 'offscreen', 'preparing'])

export function isSurfaceWaitCode(code: SurfaceStatusCode): code is SurfaceWaitCode {
  return waitCodes.has(code)
}

export function surfaceStatus(observed: SurfaceStatusObservation): SurfaceStatus {
  const { requestedInScene, presentation, isTransitioning, engine, refusal } = observed
  const facts = { requestedInScene, presentation, isTransitioning, engine }
  if (refusal) return Object.freeze({ ...facts, sceneReady: false, copyBehind: false, supported: false, reason: refusal, waitingFor: null })
  const waiting = requestedInScene && presentation !== 'scene'
  return Object.freeze({
    ...facts, sceneReady: observed.sceneReady, copyBehind: observed.copyBehind,
    supported: true, reason: null, waitingFor: waiting ? observed.wait ?? 'preparing' : null,
  })
}

/**
 * A root Surface's status as its readers see it: the store's status, refused
 * with 'capture-unavailable' where no capture engine runs. `useSurfaceStatus`
 * and the page's browser refusal both read it through here (decisions.md #130).
 */
export function rootSurfaceStatus(stored: SurfaceStatus, captureSupported: boolean): SurfaceStatus {
  if (captureSupported || !stored.supported) return stored
  return surfaceStatus({ ...stored, engine: null, refusal: 'capture-unavailable', wait: null })
}

export function sameSurfaceStatus(a: SurfaceStatus, b: SurfaceStatus): boolean {
  return a.requestedInScene === b.requestedInScene && a.presentation === b.presentation &&
    a.sceneReady === b.sceneReady && a.isTransitioning === b.isTransitioning && a.engine === b.engine && a.copyBehind === b.copyBehind &&
    a.reason === b.reason && a.waitingFor === b.waitingFor
}

export function presentedFrom(pageVisible: boolean, canvasVisible: boolean): 'page' | 'canvas' | 'none' {
  if (pageVisible) return 'page'
  if (canvasVisible) return 'canvas'
  return 'none'
}

export function surfaceViewPresentation(value: 'canvas' | 'page' | 'none'): SurfaceViewPresentation {
  if (value === 'canvas') return 'scene'
  return value === 'none' ? null : value
}
