// Surface runtime — the one owner of a `/gpu` Surface's crossing, hold and
// GPU resource state across React renders.
//
// The law: the crossing phase, whether the page holds the content, the
// readiness proof, the capture source and the work claims live in one object.
// The component's effects, the host's frame ticks and the draws' receipts all
// read and write that object, so none of them acts on state copied at an
// earlier render. The page keeps input until the incoming draw qualifies, and
// an idle Surface allocates no capture source (decisions #27 and #29).
//
// Ownership: `Surface.tsx` creates one runtime per mounted Surface and hands
// it each render's inputs; the deferred engine (`surfaceTick.ts`,
// `surfaceSlots.ts`) advances it on each frame.

import {
  captureAvailable, createDomTextureSource, crossingAtRest, setParkedHittable, crossingDraws, crossingRequest,
  readinessAtBirth, readinessReborn, readinessRegister, readinessUnregister,
  surfaceAcquire, surfaceRelease, surfaceUnclaimed,
  type CrossingState, type DomTextureSource, type SurfaceIdentity, type SurfaceReadiness,
} from '@munari/core'
import type { GpuEngine } from './gpuEngine'
import { finishBody } from '../primitives/surface/surfaceBody'
import { slotCaptureScale, syncCaptureScale } from './surfaceCaptureScale'
import { hostInternals, type GpuHost, type HostInternal, type PageHold, type RegisteredSurface } from './host'
import { mat4Identity, type Mat4 } from './math'
import {
  dockSourceHost,
  type SurfacePose, type SurfaceProps,
} from './surfaceDom'
import type { FinishModule, ShadowModule } from './surfaceModuleLoaders'
import type { RevealMember } from './surfaceRevealContext'
import { createLandingWait, type LandingWait } from './surfaceLanding'
import { materialFailed } from './surfaceStatus'
import type { GpuPassReceipt } from './webgpu'
import { createSurfaceGpuState, createSurfaceHoldState, releaseHeldPage, type SurfaceGpuState, type SurfaceHoldState } from './surfaceResources'
import type { SurfaceRefusalCode, SurfaceStatusCode, SurfaceViewPresentation } from '../primitives/surface/surfaceStatus'
import type { ContentBoxHistory } from '../primitives/surface/surfaceContentBoxes'
import type { CopyFootprint } from '../primitives/elementFootprint'

type DefaultedProps<T> = Required<Pick<SurfaceProps<T>,
  'exclusive' | 'resolution' | 'pointerEvents' | 'pointerRoute' | 'placement' | 'segments' | 'pixelSnap' | 'drawInScene' | 'renderOrder'>>

/** The props one render of a Surface resolved, read by its effects and the engine until the next render. */
export type SurfaceRenderProps<T> = DefaultedProps<T> &
  Pick<SurfaceProps<T>, 'finish' | 'uniforms' | 'onFrame' | 'onPresentationChange' | 'shadow' | 'materialFactory'> & {
    readonly size: readonly [number, number]
    readonly explicitSize: readonly [number, number] | undefined
    readonly finishMod: FinishModule | null
    readonly finishUnavailable: boolean
    readonly bleed: readonly [number, number]
    readonly shadowMod: ShadowModule | null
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
  crossing: CrossingState
  /** True while the page shows the content and takes its input. */
  pageHeld: boolean
  readonly landingWait: LandingWait
  identity: SurfaceIdentity
  readiness: SurfaceReadiness
  /** The capture read a lift waits for before its content counts as current. */
  askRead: number
  /** What the reader sees: the page copy, the scene, or null for a Surface with no page slot that the scene has not drawn. */
  presented: SurfaceViewPresentation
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
  mounted: boolean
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
  requestPresentation(): void
  /** Records a draw that sampled this Surface's capture while it draws nowhere in the scene. */
  recordSampledDraw(receipt: GpuPassReceipt): void
  /**
   * Releases this Surface's canvas resources and returns its crossing to the
   * page. It leaves the DOM alone, since React may be removing those nodes.
   * After a `canvasId` change, Surface syncs the hold when the capture root
   * moves to the new canvas.
   */
  teardown(): void
}

/**
 * An element's kept copy, drawn in place of a Surface's own content
 * (decisions.md #124): why it cannot draw yet, the store the copy fills, and
 * the footprint each paint holds inside it.
 */
export interface SurfaceCopyState {
  refusal: SurfaceRefusalCode | 'preparing' | null
  store: readonly [number, number] | null
  readonly boxes: ContentBoxHistory<CopyFootprint>
}

let tokenSeq = 1

export function createSurfaceRuntime<T>(id: string, inputs: SurfaceRenderInputs<T>): SurfaceRuntime<T> {
  // The host the capture source is registered with; claims go to it until the source is released.
  let resourceHost: GpuHost | null = null
  let workClaim: (() => void) | null = null
  let frameClaim: (() => void) | null = null
  let cleanup: (() => void) | null = null
  // The identity epoch the current registration serves; null while no source is registered.
  let acquiredEpoch: number | null = null
  let pageHold: { readonly host: GpuHost; readonly release: () => void } | null = null

  const releaseWorkClaim = () => {
    workClaim?.()
    workClaim = null
  }

  const syncPageHold = (host: GpuHost | null) => {
    if (pageHold?.host === host) return
    pageHold?.release()
    pageHold = null
    const pageHolds = host && hostInternals.get(host)?.pageHolds
    if (!host || !pageHolds) return
    const hold: PageHold = {
      holding: holdsPageWhilePreparing,
      pageEl: () => surface.props.holdEl,
      section: () => surface.props.member?.deciding(),
    }
    pageHolds.add(hold)
    host.invalidate()
    pageHold = { host, release: () => { pageHolds.delete(hold); host.invalidate() } }
  }

  // An exclusive Surface whose content is still preparing shows its page copy and will lift, so it holds its place in
  // the landing law until it draws. One whose material failed will never land, so it holds nothing, as its draws
  // take no part either (decisions.md #111). Read on each submission: a material can fail, and a teardown can drop
  // the failed one, while the content still prepares and nothing asks for presentation again.
  const holdsPageWhilePreparing = () => {
    const { props } = surface.inputs
    return surface.pageHeld && surface.mounted && captureAvailable() &&
      !materialFailed(surface.gpu.materialSlot, props.finishUnavailable)
  }

  const releasePageResources = () => {
    const idle = () => !surface.inScene && surface.crossing.phase === 'page'
    if (!idle()) return
    const internal = hostInternals.get(surface.inputs.host)
    const release = () => { if (idle()) surface.teardown() }
    if (internal) internal.deferPostRender(release)
    else release()
  }

  const registration = (host: GpuHost, captureRoot: HTMLDivElement, internal: HostInternal | undefined, acquiredEpoch: number): RegisteredSurface => {
    const g = surface.gpu
    return {
      id,
      pointerEvents: () => surface.props.pointerEvents,
      pointerRoute: () => surface.props.pointerRoute,
      exclusive: () => surface.props.exclusive,
      deformed: () => Boolean(g.geo?.deformed || g.materialSlot?.material.deformsVertices),
      hears: () => surface.props.drawInScene && crossingDraws(surface.crossing.phase).gl && !surface.pageHeld,
      observesKeyLight: () => surface.engine?.observesKeyLight(g, surface.props) ?? true,
      element: () => surface.props.liveRoot ?? captureRoot,
      sourceHost: () => surface.source?.host ?? null,
      captureRoot: () => captureRoot,
      pageEl: () => surface.props.pageEl,
      size: () => surface.props.size,
      placeEl: () => surface.props.placeEl,
      radii: () => g.upload.chrome.radii,
      geometry: () => g.geo,
      worldMat: () => surface.worldMat,
      invWorldMat: () => surface.invWorldMat,
      onRendererLost() {
        releaseWorkClaim()
        surface.setFrameClaim(false)
        surface.engine?.clearSurfaceGpuSlots(g, internal)
        surface.readiness = readinessReborn(surface.readiness)
        surface.crossing = crossingAtRest()
        surface.pageHeld = true
        surface.syncDomHold()
        releasePageResources()
      },
      upload(frame) {
        const source = surface.source
        const engine = internal?.engine
        if (!source || !host.renderer || !engine || !internal) return null
        return engine.uploadSurfaceCapture({ frame, source, surface, lighting: host.lighting, acquiredEpoch, engine, internal })
      },
      tick(frame, capture, preReadRect) {
        const source = surface.source
        const engine = internal?.engine
        if (!source || !host.renderer || !engine || !internal) {
          surface.setFrameClaim(false)
          return
        }
        engine.advanceAndTickSurface({ frame, preReadRect, source, surface, lighting: host.lighting, acquiredEpoch, engine, internal }, capture)
      },
    }
  }

  const ensureResources = () => {
    const { captureRoot, host } = surface.inputs
    if (!captureRoot || cleanup || !captureAvailable()) return
    const internal = hostInternals.get(host)

    const setupGpu = () => {
      const engine = internal?.engine
      if (!host.renderer || !engine || surface.gpu.tex) return
      surface.engine = engine
      try {
        engine.startSurfaceSlots({ engine, host, surface })
      } catch (error) {
        surface.teardown()
        throw error
      }
      surface.publishStatus()
    }

    const p0 = surface.props
    const [storeW, storeH] = surface.copy?.store ?? p0.size
    const source = createDomTextureSource(captureRoot, storeW, storeH, {
      scale: slotCaptureScale(p0),
      live: p0.effectiveLive,
    })
    surface.source = source
    setParkedHittable(source.element, p0.pointerEvents !== 'none')
    resourceHost = host
    dockSourceHost(source, p0.dockEl)
    surface.gpu.upload.lastPaint = -1
    const unsubPaint = source.subscribePaint(() => {
      const wake = host.claimWork()
      queueMicrotask(wake)
    })
    const unsubReady = host.onReady(setupGpu)

    const token = tokenSeq++
    surface.identity = surfaceAcquire(surface.identity, token)
    surface.readiness = readinessRegister(surface.readiness, id)
    const epoch = surface.identity.epoch
    acquiredEpoch = epoch
    const unregHost = host.registerSurface(registration(host, captureRoot, internal, epoch))
    cleanup = () => {
      acquiredEpoch = null
      unregHost()
      unsubReady()
      unsubPaint()
      releaseWorkClaim()
      surface.setFrameClaim(false)
      resourceHost = null
      surface.readiness = readinessUnregister(surface.readiness, id)
      surface.identity = surfaceRelease(surface.identity, token)
      surface.engine?.clearSurfaceGpuSlots(surface.gpu, internal)
      surface.engine?.clearCapturePointerMirror(surface.props.liveRoot)
      surface.engine?.endScenePlacement(surface.hold)
      source.dispose()
      if (surface.source === source) surface.source = null
    }
    setupGpu()
  }

  const surface: SurfaceRuntime<T> = {
    id,
    inputs,
    get props() { return surface.inputs.props },
    publishStatus: () => {},
    crossing: crossingAtRest(),
    pageHeld: true,
    landingWait: createLandingWait(() => { if (surface.mounted) surface.reconcileWorkClaim() }),
    identity: surfaceUnclaimed(),
    readiness: readinessAtBirth(),
    askRead: 0,
    presented: inputs.props.exclusive ? 'page' : null,
    refusal: null,
    copy: null,
    inScene: false,
    mounted: true,
    pose: { x: 0, y: 0, z: 0 },
    source: null,
    engine: null,
    worldMat: mat4Identity(),
    invWorldMat: mat4Identity(),
    gpu: createSurfaceGpuState<T>(),
    hold: createSurfaceHoldState(),

    setFrameClaim(active) {
      if (active && !frameClaim && resourceHost) frameClaim = resourceHost.claimWork()
      else if (!active && frameClaim) { frameClaim(); frameClaim = null }
    },

    reconcileWorkClaim() {
      const { props } = surface.inputs
      const revealPending = props.member?.deciding() !== undefined
      const needsWork = surface.source && surface.engine && (surface.landingWait.held ||
        surface.engine.needsSurfaceWorkClaim(surface.crossing, surface.gpu, props.drawInScene, props.finishUnavailable, revealPending))
      if (needsWork && !workClaim && resourceHost) workClaim = resourceHost.claimWork()
      else if (!needsWork && workClaim) releaseWorkClaim()
    },

    syncCaptureBody() {
      const { props } = surface.inputs
      // A lifting copy in the capture root feeds only the scene, so it takes the scene's body (decisions/gpu.md #84).
      const standsInForPage = props.exclusive && surface.copy === null && surface.pageHeld && !surface.hold.captureSnapshot
      const wrote = surface.engine?.syncMaterialBody(surface.gpu, surface.source, finishBody(props.finish), standsInForPage)
      if (wrote && surface.source && surface.crossing.phase === 'lifting') surface.askRead = Math.max(surface.askRead, surface.source.nextRead())
    },

    headedToScene() {
      const { drawInScene, finishUnavailable } = surface.inputs.props
      return surface.inScene && !(drawInScene && materialFailed(surface.gpu.materialSlot, finishUnavailable))
    },

    materialChanged() {
      surface.engine?.syncSurfacePad(surface)
      surface.syncCaptureBody()
      // Runs when a material is selected, turns ready or rejects: a rejection ends the lift, a replacement starts one.
      if (surface.mounted && surface.source && surface.inputs.host.renderer) {
        const next = crossingRequest(surface.crossing, surface.headedToScene())
        if (next !== surface.crossing) surface.enterCrossing(next)
      }
      surface.reconcileWorkClaim()
      surface.publishStatus()
    },

    syncDomHold() {
      const { captureRoot, host, props } = surface.inputs
      const engine = surface.engine
      if (!captureRoot || !engine) return
      const nextPres: SurfaceViewPresentation = surface.pageHeld ? (props.exclusive ? 'page' : null) : 'scene'
      engine.syncSurfaceDomHold({
        host,
        phase: surface.crossing.phase,
        pageHeld: surface.pageHeld,
        exclusive: props.exclusive,
        explicitSize: props.explicitSize,
        contentSize: props.size,
        pageNode: props.pageEl,
        holdNode: props.holdEl,
        placeNode: props.placeEl,
        liveNode: props.liveRoot,
        captureRoot,
        state: surface.hold,
        source: surface.source,
        motion: { live: props.effectiveLive, shownReadAt: surface.gpu.shownReadAt },
        rescale: () => syncCaptureScale(surface.source, host, surface.props),
      })
      syncCaptureScale(surface.source, host, props)
      surface.syncCaptureBody()
      if (nextPres === surface.presented) return
      surface.presented = nextPres
      const notify = () => {
        if (!surface.mounted) return
        surface.props.onPresentationChange?.(nextPres)
        if (nextPres !== 'scene' && surface.hold.video) surface.requestPresentation()
        surface.publishStatus()
      }
      const internal = hostInternals.get(host)
      if (internal) internal.deferPostRender(notify)
      else notify()
    },

    enterCrossing(next) {
      surface.crossing = next
      const { source } = surface
      if (next.phase === 'lifting' || next.phase === 'gl') {
        surface.landingWait.clear()
        if (source) {
          surface.askRead = source.nextRead()
          surface.gpu.samplesPending = null
          source.repaint({ immediate: true })
        }
      }
      if (next.phase === 'page') surface.pageHeld = true
      surface.syncDomHold()
      surface.reconcileWorkClaim()
    },

    requestPresentation() {
      const { host, activeInScene, observesStatus, props } = surface.inputs
      const engine = hostInternals.get(host)?.engine
      // A copy's refusal is its own: the copy module refuses what it cannot copy.
      const refusal = surface.copy ? surface.copy.refusal : activeInScene && engine
        ? engine.exclusiveContentRefusal(props.liveRoot, surface.hold, surface.pageHeld, props)
        : props.exclusive ? 'preparing' : null
      const captureRequested = activeInScene && refusal === null
      if (observesStatus) surface.refusal = refusal
      surface.inScene = captureRequested
      syncPageHold(activeInScene && refusal === 'preparing' && props.exclusive && props.drawInScene ? host : null)
      if (captureRequested) ensureResources()
      const source = surface.source
      if (!source) {
        surface.publishStatus()
        return
      }
      const wantGl = surface.headedToScene() && Boolean(host.renderer)
      const current = surface.crossing
      const next = engine?.requestGpuCrossing(current, wantGl, surface.hold) ?? crossingRequest(current, wantGl)
      if (next !== current) {
        surface.enterCrossing(next)
        host.invalidate()
      }
      releasePageResources()
      surface.publishStatus()
    },

    recordSampledDraw(receipt) {
      const { engine, gpu: { tex } } = surface
      if (!engine || !tex || acquiredEpoch === null) return
      engine.recordSampledDraw(surface, acquiredEpoch, tex, receipt)
      if (surface.mounted) surface.reconcileWorkClaim()
    },

    teardown() {
      if (!surface.mounted) syncPageHold(null)
      surface.crossing = crossingAtRest()
      surface.pageHeld = true
      releaseHeldPage(surface.hold)
      surface.hold.video?.enterPage()
      const release = cleanup
      cleanup = null
      release?.()
    },
  }
  return surface
}
