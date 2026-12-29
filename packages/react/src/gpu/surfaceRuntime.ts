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
  captureAvailable, createDomTextureSource, crossingAtRest, setParkedHittable, crossingDraws, crossingPresentation, crossingRequest,
  readinessAtBirth, readinessReborn, readinessRegister, readinessUnregister,
  surfaceAcquire, surfaceRelease, surfaceUnclaimed, type DomTextureSource,
} from '@munari/core'
import { finishBody } from '../primitives/surface/surfaceBody'
import { slotCaptureScale, syncCaptureScale } from './surfaceCaptureScale'
import type { DirectMediaSlot } from './surfaceDirectMediaSlot'
import { hostInternals, type GpuHost, type HostInternal, type PageHold, type RegisteredSurface, type SurfaceFrame } from './host'
import { mat4Identity } from './math'
import { dockSourceHost } from './surfaceDom'
import { createLandingWait } from './landingWait'
import { crossingUnsettled, materialRefusal } from './surfaceStatus'
import { createSurfaceGpuState, createSurfaceHoldState, releaseHeldPage } from './surfaceResources'
import type { SurfaceRenderInputs, SurfaceRuntime } from './surfaceRuntimeTypes'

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
  // A `drawInScene` change waits for the next frame start (#95).
  let restartAtFrameStart = false

  const restartIfAsked = () => {
    const restart = restartAtFrameStart && crossingDraws(surface.crossing.phase).gl
    restartAtFrameStart = false
    if (!restart) return
    surface.enterCrossing(crossingAtRest())
    surface.requestPresentation()
  }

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

  // Exclusive preparing Surfaces hold their place until they draw; failed materials hold nothing (decisions.md #111).
  const holdsPageWhilePreparing = () => {
    const { props } = surface.inputs
    const canCapture = captureAvailable() || Boolean(surface.hold.directMedia || surface.hold.directMediaPending)
    return surface.pageHeld && surface.mounted && canCapture &&
      materialRefusal(surface.gpu, props.finishUnavailable) === null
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
    const tickOn = (frame: SurfaceFrame, preReadRect?: DOMRect | null) => {
      const source = surface.source
      const engine = internal?.engine
      if (!source || !host.renderer || !engine || !internal) return null
      return { frame, preReadRect, source, surface, lighting: host.lighting, acquiredEpoch, engine, internal }
    }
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
      resting: () => surface.resting,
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
        surface.enterPage()
        surface.syncDomHold()
        releasePageResources()
        surface.deliverStatus()
      },
      drawsInScene: () => surface.props.drawInScene && crossingPresentation(surface.crossing.phase).gl,
      hasSamplers: () => surface.samplers.size > 0,
      submitted(frame) {
        const { samplers, sampledNow } = surface
        if (surface.props.drawInScene) {
          samplers.clear()
          sampledNow.clear()
          return
        }
        for (const id of samplers) {
          if (sampledNow.has(id)) continue
          const sampler = internal?.surfaces.get(id)
          if (!sampler?.drawsInScene() || frame.drewColor.has(id)) samplers.delete(id)
        }
        sampledNow.clear()
        if (samplers.size === 0) surface.returnToPage()
      },
      upload(frame) {
        restartIfAsked()
        const tick = tickOn(frame)
        return tick && tick.engine.uploadSurfaceCapture(tick)
      },
      tick(frame, capture, preReadRect) {
        restartIfAsked()
        const tick = tickOn(frame, preReadRect)
        if (tick) tick.engine.advanceAndTickSurface(tick, capture)
        else surface.setFrameClaim(false)
      },
    }
  }

  let directMedia: DirectMediaSlot | null = null
  const dmSlot = (engine: HostInternal['engine'] | undefined) => engine ? (directMedia ??= engine.createDirectMediaSlot()) : null

  const attachSource = (source: DomTextureSource, host: GpuHost, captureRoot: HTMLDivElement, internal: HostInternal | undefined) => {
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
    surface.source = source
    const park = surface.hold.directMedia?.kind !== 'video'
    resourceHost = host
    if (park) { setParkedHittable(source.element, p0.pointerEvents !== 'none'); dockSourceHost(source, p0.dockEl) }
    surface.gpu.upload.lastPaint = -1
    surface.gpu.upload.extraUploads = 0
    surface.copy?.boxes.restart()
    surface.copy?.clearDrawWait()
    const drawOnce = () => {
      const wake = host.claimWork()
      queueMicrotask(wake)
    }
    const unsubPaint = source.subscribePaint(() => {
      if (surface.resting) internal?.sleepFarAway(surface.props.placeEl)
      drawOnce()
    })
    const unsubRetouches = source.retouches?.subscribe(drawOnce)
    // The content stays on the page while a copy of it warms the capture root.
    const unfollow = !surface.hold.directMedia && p0.liveRoot && source.retouches?.follow(p0.liveRoot)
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
      unsubRetouches?.()
      if (unfollow) unfollow()
      releaseWorkClaim()
      surface.setFrameClaim(false)
      resourceHost = null
      surface.readiness = readinessUnregister(surface.readiness, id)
      surface.identity = surfaceRelease(surface.identity, token)
      surface.engine?.clearSurfaceGpuSlots(surface.gpu, internal)
      surface.engine?.clearCapturePointerMirror(surface.props.liveRoot)
      surface.engine?.endScenePlacement(surface.hold)
      surface.hold.directMedia = null
      surface.hold.directMediaPending = false
      source.dispose()
      if (surface.source === source) surface.source = null
    }
    setupGpu()
  }

  const ensureResources = () => {
    const { captureRoot, host } = surface.inputs
    if (!captureRoot || cleanup) return
    const internal = hostInternals.get(host)
    if (dmSlot(internal?.engine)?.start(surface, host, captureRoot, internal, (source) => { if (!cleanup) attachSource(source, host, captureRoot, internal) })) return
    if (!captureAvailable()) return
    const p0 = surface.props
    const [storeW, storeH] = surface.copy?.store ?? p0.size
    const source = createDomTextureSource(captureRoot, storeW, storeH, {
      scale: slotCaptureScale(p0),
      live: p0.effectiveLive,
    })
    attachSource(source, host, captureRoot, internal)
  }

  // Moves the content where the crossing puts it and publishes the presentation.
  // False when the Surface has no capture root or engine to hold it with; the presentation is published either way.
  const holdDom = (): boolean => {
    const { captureRoot, host, props } = surface.inputs
    const engine = surface.engine
    if (!captureRoot || !engine) {
      reportPresentationAfterRender()
      return false
    }
    engine.syncSurfaceDomHold({
      host,
      phase: surface.crossing.phase,
      pageHeld: surface.pageHeld,
      resting: surface.resting,
      exclusive: props.exclusive,
      explicitSize: props.explicitSize,
      contentSize: props.size,
      pageNode: props.pageEl,
      holdNode: props.holdEl,
      standIn: surface.copy?.standIn ?? null,
      placeNode: props.placeEl,
      liveNode: props.liveRoot,
      captureRoot,
      state: surface.hold,
      source: surface.source,
      motion: { live: props.effectiveLive, shownReadAt: surface.gpu.shownReadAt },
      stopMotion: surface.copy?.motionStop() ?? null,
      rescale: () => syncCaptureScale(surface.source, host, surface.props),
    })
    reportPresentationAfterRender()
    return true
  }

  const reportPresentationAfterRender = () => {
    if (surface.presentation() === surface.reported) return
    const internal = hostInternals.get(surface.inputs.host)
    if (internal) internal.deferPostRender(surface.reportPresentation)
    else surface.reportPresentation()
  }

  const resolvePresentationRefusal = (engine: HostInternal['engine'] | undefined) =>
    dmSlot(engine)?.resolveRefusal(surface, engine) ?? {
      usesDirect: false,
      refusal: surface.copy ? surface.copy.refusal : surface.inputs.props.exclusive ? 'preparing' as const : null,
      directMediaRefused: false,
    }

  const surface: SurfaceRuntime<T> = {
    id,
    inputs,
    get props() { return surface.inputs.props },
    publishStatus: () => {},
    deliverStatus: () => {},
    crossing: crossingAtRest(),
    pageHeld: true,
    landingWait: createLandingWait(() => { if (surface.mounted) surface.reconcileWorkClaim() }),
    resting: false,
    identity: surfaceUnclaimed(),
    readiness: readinessAtBirth(),
    askRead: 0,
    presentation: () => surface.pageHeld ? (surface.props.exclusive ? 'page' : null) : 'scene',
    reported: inputs.props.exclusive ? 'page' : null,
    refusal: null,
    copy: null,
    inScene: false,
    mounted: true,
    onPage: true,
    samplers: new Set(),
    sampledNow: new Set(),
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
      const nowMs = (resourceHost && hostInternals.get(resourceHost)?.frameClockMs()) ?? performance.now()
      const needsWork = surface.source && surface.engine && (surface.landingWait.held ||
        surface.engine.needsSurfaceWorkClaim(surface.crossing, surface.gpu, props.drawInScene, props.finishUnavailable, revealPending, nowMs))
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
      return surface.inScene && !(drawInScene && materialRefusal(surface.gpu, finishUnavailable) !== null)
    },

    transitioning() {
      return crossingUnsettled({ inScene: surface.headedToScene(), pageHeld: surface.pageHeld, crossing: surface.crossing }, surface.props.exclusive)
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
      if (!holdDom()) return
      syncCaptureScale(surface.source, surface.inputs.host, surface.props)
      surface.syncCaptureBody()
    },

    reportPresentation: () => {
      const next = surface.presentation()
      if (!surface.mounted || next === surface.reported) return
      surface.reported = next
      surface.props.onPresentationChange?.(next)
      if (next !== 'scene' && surface.hold.video) surface.requestPresentation()
      surface.publishStatus()
    },

    enterCrossing(next) {
      surface.crossing = next
      const { source } = surface
      if (next.phase === 'lifting' || next.phase === 'gl') {
        surface.landingWait.clear()
        if (source) {
          surface.askRead = source.nextRead()
          surface.gpu.samplesPending = null
          surface.gpu.normalsPendingSinceMs = null
          source.repaint({ immediate: true })
        }
      }
      if (next.phase === 'page') surface.enterPage()
      surface.syncDomHold()
      surface.reconcileWorkClaim()
    },

    enterPage() {
      surface.pageHeld = true
      surface.resting = false
      surface.samplers.clear()
      surface.sampledNow.clear()
    },

    requestPresentation() {
      const { host, activeInScene, observesStatus, props } = surface.inputs
      const engine = hostInternals.get(host)?.engine
      const { usesDirect, refusal, directMediaRefused } = resolvePresentationRefusal(engine)
      const captureRequested = activeInScene && refusal === null
      // A Surface asked out of the scene checks its material's attributes again on its next lift (decisions.md #137).
      if (!captureRequested) surface.gpu.attributesMissing = null
      if (observesStatus) surface.refusal = refusal
      surface.inScene = captureRequested
      syncPageHold(activeInScene && refusal === 'preparing' && props.exclusive && props.drawInScene ? host : null)
      if (captureRequested || (usesDirect && !surface.hold.directMedia)) ensureResources()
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
      if (!directMediaRefused) releasePageResources()
      surface.publishStatus()
    },

    recordSampledDraw(receipt, presenter, shown) {
      // A draw that names no Surface could never leave the samplers, so it cannot release the page (decisions.md #95).
      if (presenter === undefined) return
      // A draw that binds a placeholder shows nothing of the Surface, so it is not yet a sampler.
      if (shown && acquiredEpoch !== null && crossingDraws(surface.crossing.phase).gl && receipt.colorWritten && receipt.triangles > 0) {
        surface.samplers.add(presenter)
        surface.sampledNow.add(presenter)
      }
      const { engine, gpu: { tex } } = surface
      if (!shown || !engine || !tex || acquiredEpoch === null) return
      const { canvas } = surface.inputs.host
      if (canvas && receipt.colorWritten && receipt.triangles > 0) surface.source?.retouches?.shown(canvas)
      engine.recordSampledDraw(surface, acquiredEpoch, tex, receipt)
      if (surface.mounted) surface.reconcileWorkClaim()
    },

    returnToPage() {
      if (surface.pageHeld || !crossingDraws(surface.crossing.phase).gl) return
      surface.enterCrossing(crossingAtRest())
      surface.requestPresentation()
    },

    restartFromPage() {
      if (!crossingDraws(surface.crossing.phase).gl) return
      restartAtFrameStart = true
      hostInternals.get(surface.inputs.host)?.drawBeforePaint()
    },

    leaveHost() {
      syncPageHold(null)
      surface.crossing = crossingAtRest()
      surface.pageHeld = true
      if (surface.onPage) holdDom()
      surface.teardown()
    },

    teardown() {
      directMedia?.stop()
      surface.hold.directMediaPending = false
      surface.crossing = crossingAtRest()
      surface.enterPage()
      releaseHeldPage(surface.hold)
      surface.hold.contentPress?.watch.stop()
      surface.hold.contentPress = null
      surface.hold.video?.enterPage()
      const release = cleanup
      cleanup = null
      release?.()
    },
  }
  return surface
}
