// Surface runtime types — the shape of a `/gpu` Surface's runtime, the
// props one render resolves for it, and an ElementSurface's kept copy.
//
// The law: these types describe the one object that owns a Surface's
// crossing, hold and GPU resources across renders (surfaceRuntime.ts). The
// modules the engine advances it with import the shape from here, so none
// of them loads the runtime's implementation to name it.
//
// Ownership: surfaceRuntime.ts creates the runtime; Surface.tsx hands it each
// render's inputs.

import type {
  CrossingState, DomTextureSource, MotionPoses, SurfaceIdentity, SurfaceReadiness,
} from '@munari/core'
import type { GpuEngine } from './gpuEngine'
import type { GpuHost } from './host'
import type { Mat4 } from './math'
import type { SurfacePose, SurfaceProps } from './surfaceDom'
import type { SurfaceEffect } from './surfaceEffect'
import type { FinishModule } from './surfaceModuleLoaders'
import type { RevealMember } from './surfaceRevealContext'
import type { LandingWait } from './landingWait'
import type { GpuPassReceipt } from './webgpu'
import type { SurfaceGpuState, SurfaceHoldState } from './surfaceResources'
import type { SurfaceRefusalCode, SurfaceStatusCode, SurfaceViewPresentation } from '../primitives/surface/surfaceStatus'
import type { ContentBoxHistory } from '../primitives/surface/surfaceContentBoxes'
import type { CopyFootprint } from '../primitives/elementFootprint'

type DefaultedProps<T> = Required<Pick<SurfaceProps<T>,
  'exclusive' | 'resolution' | 'pointerEvents' | 'pointerRoute' | 'placement' | 'segments' | 'pixelSnap' | 'drawInScene' | 'renderOrder'>>

/** The props one render of a Surface resolved, read by its effects and the engine until the next render. */
export type SurfaceRenderProps<T> = DefaultedProps<T> &
  Pick<SurfaceProps<T>, 'finish' | 'uniforms' | 'onFrame' | 'onPresentationChange' | 'materialFactory'> & {
    readonly size: readonly [number, number]
    readonly explicitSize: readonly [number, number] | undefined
    readonly finishMod: FinishModule | null
    readonly finishUnavailable: boolean
    readonly bleed: readonly [number, number]
    /** One of each kind; none while the Surface is drawn nowhere in the scene. */
    readonly effects: readonly SurfaceEffect[]
    readonly pageEl: HTMLDivElement | null
    /** The element whose client rect places a `'match-dom'` Surface: its page slot, or an ElementSurface's element. */
    readonly placeEl: HTMLElement | null
    /**
     * The page node the scene's draw replaces while it holds the Surface: an
     * exclusive Surface's page slot or an exclusive ElementSurface's element.
     * Null when the page keeps showing (`exclusive={false}`).
     */
    readonly holdEl: HTMLElement | null
    /** The element whose border, radii, shadow and outline the plane draws: the live root, or an ElementSurface's element. */
    readonly chromeEl: HTMLElement | null
    readonly dockEl: HTMLDivElement | null
    readonly liveRoot: HTMLDivElement | null
    readonly materialProp: SurfaceProps<T>['material']
    readonly effectiveLive: boolean
    /** Whether it sleeps far from the window, unlike one placed by hand. */
    readonly sleepsFarAway: boolean
    readonly member: RevealMember | undefined
  }

/** What one render of a Surface hands its runtime. */
export interface SurfaceRenderInputs<T> {
  readonly host: GpuHost
  readonly captureRoot: HTMLDivElement | null
  readonly activeInScene: boolean
  readonly observesStatus: boolean
  readonly props: SurfaceRenderProps<T>
}

export interface SurfaceRuntime<T> {
  readonly id: string
  inputs: SurfaceRenderInputs<T>
  readonly props: SurfaceRenderProps<T>
  publishStatus: () => void
  /** Publishes the status now. A renderer loss runs it before `onRendererLost`, so that callback reads the Surface on the page. */
  deliverStatus: () => void
  crossing: CrossingState
  /** True while the page shows the content and takes its input. */
  pageHeld: boolean
  readonly landingWait: LandingWait
  /** Whether it is awake past the residency band and does no work there (`surfaceRest.ts`). */
  resting: boolean
  identity: SurfaceIdentity
  readiness: SurfaceReadiness
  /** The capture read a lift waits for before its content counts as current. */
  askRead: number
  /**
   * What the reader sees: the page copy, the scene, or null for a Surface with no page slot that the scene has not
   * drawn. Read from `pageHeld` and `exclusive`, so it holds whether or not the DOM hold could run.
   */
  presentation(): SurfaceViewPresentation
  /** The presentation `onPresentationChange` last reported. */
  reported: SurfaceViewPresentation
  /** Reports `presentation()` to `onPresentationChange` when it differs from the last report and the Surface is mounted. */
  reportPresentation(): void
  refusal: SurfaceStatusCode | null
  /** The kept copy an ElementSurface draws through this runtime; null for a Surface's own content. */
  copy: SurfaceCopyState | null
  /** Whether the last presentation request asked for the scene. */
  inScene: boolean
  /**
   * Whether the crossing heads for the scene: the last presentation request
   * asked for it, and the material the Surface draws in the scene has not
   * failed. A Surface whose material failed keeps its resources, so a
   * replacement can lift it, but its lift ends and the page holds it
   * (decisions.md #111).
   */
  headedToScene(): boolean
  /** Whether the Surface is still moving toward where it was asked to be: its status's `isTransitioning`. */
  transitioning(): boolean
  /** Whether the Surface is on a host's canvas: false between leaving one host and joining the next, and after unmount. */
  mounted: boolean
  /** Whether the Surface's content stays in the document: false once React unmounts the Surface. */
  onPage: boolean
  /**
   * For a Surface drawn nowhere in the scene: the Surfaces whose draws sampled
   * its capture with color and have not left the scene since (decisions.md #95).
   */
  readonly samplers: Set<string>
  /** The samplers whose draw in the submission being received sampled it with color. */
  readonly sampledNow: Set<string>
  pose: SurfacePose
  source: DomTextureSource | null
  engine: GpuEngine | null
  readonly worldMat: Mat4
  readonly invWorldMat: Mat4
  readonly gpu: SurfaceGpuState<T>
  readonly hold: SurfaceHoldState
  setFrameClaim(active: boolean): void
  reconcileWorkClaim(): void
  syncCaptureBody(): void
  materialChanged(): void
  syncDomHold(): void
  /**
   * Moves the crossing to `next`, which must differ from the current state.
   * A lift that begins, from the page or back from landing, waits for a
   * capture read after it began (decisions.md #65).
   */
  enterCrossing(next: CrossingState): void
  /** Marks a crossing that has come to rest at the page: the page shows the Surface, and no draw samples it. */
  enterPage(): void
  requestPresentation(): void
  /**
   * Records a draw by the Surface `presenter` that bound this Surface's
   * capture while it draws nowhere in the scene. `shown` is false when the
   * capture had not uploaded and the draw bound a placeholder.
   */
  recordSampledDraw(receipt: GpuPassReceipt, presenter: string | undefined, shown: boolean): void
  /**
   * Gives a Surface whose page is released back to the page and asks for a new
   * lift, which releases the page again once a draw shows it. Runs inside the
   * frame whose draw no longer showed it: the last sampler of a
   * `drawInScene={false}` Surface left.
   */
  returnToPage(): void
  /**
   * Starts a crossing past the page again from the page, at the start of the
   * canvas's next frame, and asks for that frame before the paint:
   * `drawInScene` changed, so the warm-up and the evidence that released the
   * page belong to the old mode.
   */
  restartFromPage(): void
  /**
   * Releases this Surface's canvas resources and returns its crossing to the
   * page. It leaves the DOM alone.
   */
  teardown(): void
  /**
   * Leaves the host's canvas, on unmount or a `canvasId` change. A Surface
   * that stays in the document gets its content back on the page first,
   * because disposing the capture source detaches the capture root and the
   * content inside it.
   */
  leaveHost(): void
}

/**
 * An element's kept copy, drawn in place of a Surface's own content
 * (decisions.md #124): why it cannot draw yet, the store the copy fills, and
 * the footprint each paint holds inside it.
 */
export interface SurfaceCopyState {
  refusal: SurfaceRefusalCode | 'preparing' | null
  /** The copy the scene draws is older than the element (SurfaceStatus.copyBehind). */
  readonly behind: boolean
  store: readonly [number, number] | null
  readonly boxes: ContentBoxHistory<ShownCopy>
  /** Called as a new source starts: it has painted no older copy. */
  clearDrawWait(): void
  /**
   * The wrapper the copy lands in. It is inert, so selection and find-in-page
   * reach the element and not its copy as well, except
   * while an exclusive hold hides the element: then the copy stands in for it.
   */
  readonly standIn: HTMLElement
  /**
   * What an exclusive hold calls to stop the element's motion at the pose
   * of the copy the scene draws, returning what runs it on; null while no
   * copy is uploaded or the copy follows the element's running motion
   * ('live').
   */
  motionStop(): (() => () => void) | null
  /**
   * Called after each draw that writes color, once the upload holds its
   * paint's pixels: a stopped motion moves to the pose of the copy just drawn, so the landing shows the pose the scene drew last. Not after
   * an upload, since the tick that lands can upload a copy it never draws.
   * The held element is hidden, so the move is not seen.
   */
  followShownCopy(): void
}

/** Where a copy's paint lies in the store, and the poses of the motion it copied. */
export interface ShownCopy extends CopyFootprint {
  readonly motion: MotionPoses
}
