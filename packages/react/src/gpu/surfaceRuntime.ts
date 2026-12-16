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
} from '@munari/core'
import { finishBody } from '../primitives/surface/surfaceBody'
import { slotCaptureScale, syncCaptureScale } from './surfaceCaptureScale'
import { hostInternals, type GpuHost, type HostInternal, type PageHold, type RegisteredSurface } from './host'
import { mat4Identity } from './math'
import { dockSourceHost } from './surfaceDom'
import { createLandingWait } from './landingWait'
import { materialFailed } from './surfaceStatus'
import { createSurfaceGpuState, createSurfaceHoldState, releaseHeldPage } from './surfaceResources'
import type { SurfaceRenderInputs, SurfaceRuntime } from './surfaceRuntimeTypes'
import type { SurfaceViewPresentation } from '../primitives/surface/surfaceStatus'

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
    surface.gpu.upload.extraUploads = 0
    surface.copy?.boxes.restart()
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
