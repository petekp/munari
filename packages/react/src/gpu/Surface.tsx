// WebGPU Surface — one retained HTML tree across page and scene.
// The page keeps input until the incoming draw qualifies. An idle Surface
// allocates no capture source. The deferred GPU engine owns the DOM handoff
// and the host delivers presentation callbacks after the draw (decisions #27 and #29).

import { use, useCallback, useMemo, useRef, useState } from 'react'
import { useRevealMember } from './surfaceRevealContext'
import { renderSurfacePortal } from './surfacePortal'
import {
  captureAvailable, createDomTextureSource, crossingAtRest, crossingDraws,
  crossingRequest, readinessAtBirth, readinessReborn, readinessRegister,
  readinessUnregister, surfaceAcquire, surfaceRelease, surfaceUnclaimed,
  type CrossingState, type DomTextureSource, type SurfaceIdentity, type SurfaceReadiness,
} from '@munari/core'
import { usePageTargetAttachment } from '../primitives/pageTarget'
import type { GpuEngine } from './gpuEngine'
import { useSurfaceStatusReporter, type SurfaceStatusCode, type SurfaceStatusObservation } from './surfaceStatus'
import { mat4Identity, type Mat4 } from './math'
import { GpuHostContext, getOrCreateGpuHost, hostInternals, type RegisteredSurface } from './host'
import {
  buildSurfaceSlotStyle, dockSourceHost, liveRootStyle,
  observeElementSize, observeSurfaceMutations, resolveBleed, resolveInitialScale,
  useCaptureRoot, useFinishModule, useIsoLayoutEffect as useIsoEffect, useShadowModule, useSurfaceResidency,
  syncPagePhase, type SurfacePose, type SurfacePresentation, type SurfaceProps,
} from './surfaceDom'
import {
  createSurfaceGpuState, createSurfaceHoldState,
  type SurfaceGpuState, type SurfaceHoldState,
} from './surfaceResources'

export type { GpuViewport, SurfaceFrameContext, SurfacePose, SurfacePresentation, SurfaceProps, SurfaceRefreshMode } from './surfaceDom'

let surfaceSeq = 0
let tokenSeq = 1

export function Surface<TUniforms = Record<string, never>>({
  canvasId = '', inScene = true, exclusive = true, target, size, resolution = 'auto', refresh = 'auto', liveFallback = 'freeze',
  refreshKey, pointerEvents = 'geometry', pointerRoute = 'auto', placement = 'match-dom', segments = [1, 1], pixelSnap = false,
  bleed, shadow, finish, material: materialProp, uniforms, materialFactory, onFrame, onPresentationChange, onStatusChange, children,
}: SurfaceProps<TUniforms>) {
  const inheritedHost = use(GpuHostContext)
  const host = inheritedHost ?? getOrCreateGpuHost(canvasId)
  const [surfaceId] = useState(() => `gpu-surface-${surfaceSeq++}`)
  const [pageEl, setPageEl] = useState<HTMLDivElement | null>(null)
  const [boundaryEl, setBoundaryEl] = useState<HTMLDivElement | null>(null)
  const [dockEl, setDockEl] = useState<HTMLDivElement | null>(null)
  const [liveRoot, setLiveRoot] = useState<HTMLDivElement | null>(null)
  const captureRoot = useCaptureRoot()

  usePageTargetAttachment(exclusive ? target : undefined, boundaryEl, pageEl, false)

  const finishModule = useFinishModule(Boolean(finish))
  const finishUnavailable = finishModule === 'unavailable'
  const finishMod = finishUnavailable ? null : finishModule
  const shadowMod = useShadowModule(Boolean(shadow))
  const [bleedX, bleedY] = resolveBleed(bleed)
  const [measured, setMeasured] = useState<readonly [number, number]>(() => size ?? [320, 180])
  const effectiveSize: readonly [number, number] = size ?? measured
  const [member, notifyStatus] = useRevealMember(host, pageEl, onStatusChange)
  const observesStatus = Boolean(notifyStatus)
  const { effectiveLive, activeInScene, residencyReason } = useSurfaceResidency(
    host, inScene, exclusive, placement, pageEl, refresh, liveFallback, observesStatus,
  )
  const inSceneRef = useRef(false)
  const requestPresentationRef = useRef<(() => void) | null>(null)
  const renderProps = {
    size: effectiveSize, explicitSize: size, exclusive, finish, finishMod, finishUnavailable, uniforms, onFrame,
    onPresentationChange, pointerEvents, pointerRoute, placement, pixelSnap, bleed: [bleedX, bleedY] as const,
    shadow, shadowMod, resolution, pageEl, dockEl, liveRoot, materialFactory, materialProp,
    effectiveLive, segments, member,
  }
  const propsRef = useRef(renderProps)
  propsRef.current = renderProps
  const prevLiveRef = useRef(effectiveLive)
  const prevRefreshKeyRef = useRef(refreshKey)

  const mountedRef = useRef(true)
  const sourceRef = useRef<DomTextureSource | null>(null)
  const captureEngineRef = useRef<GpuEngine | null>(null)
  const gpuRef = useRef<SurfaceGpuState<TUniforms> | null>(null)
  gpuRef.current ??= createSurfaceGpuState<TUniforms>()
  const crossingRef = useRef<CrossingState>(crossingAtRest())
  const pageHeldRef = useRef(true)
  const identityRef = useRef<SurfaceIdentity>(surfaceUnclaimed())
  const readinessRef = useRef<SurfaceReadiness>(readinessAtBirth())
  const askReadRef = useRef(0)
  const workClaimRef = useRef<(() => void) | null>(null)
  const frameClaimRef = useRef<(() => void) | null>(null)
  const presentedRef = useRef<SurfacePresentation>('page')
  const refusalRef = useRef<SurfaceStatusCode | null>(null)
  const worldMatRef = useRef<Mat4>(mat4Identity())
  const invWorldMatRef = useRef<Mat4>(mat4Identity())
  const poseRef = useRef<SurfacePose>({ x: 0, y: 0, z: 0 })
  const holdStateRef = useRef<SurfaceHoldState | null>(null)
  holdStateRef.current ??= createSurfaceHoldState()
  const cleanupRef = useRef<(() => void) | null>(null)
  const bodyColor = finish?.color ?? null

  const readStatus = useCallback((): SurfaceStatusObservation => {
    const slot = gpuRef.current?.materialSlot
    return {
      requested: inScene,
      presentation: exclusive || presentedRef.current === 'scene' ? presentedRef.current : 'none',
      refusal: refusalRef.current,
      residency: residencyReason,
      renderer: hostInternals.get(host)?.rendererStatus ?? 'canvas-missing',
      materialFailed: (finishUnavailable || slot?.rejected === true) && !slot?.material.isReady(),
    }
  }, [exclusive, host, inScene, residencyReason, finishUnavailable])
  const publishStatus = useSurfaceStatusReporter(readStatus, notifyStatus)

  const setFrameClaim = useCallback((active: boolean) => {
    if (active && !frameClaimRef.current) frameClaimRef.current = host.claimWork()
    else if (!active && frameClaimRef.current) { frameClaimRef.current(); frameClaimRef.current = null }
  }, [host])

  const reconcileWorkClaim = useCallback(() => {
    const state = gpuRef.current
    const engine = captureEngineRef.current
    const needsWork = sourceRef.current && state && engine?.needsSurfaceWorkClaim(crossingRef.current, state, Boolean(propsRef.current.shadow), propsRef.current.finishUnavailable)
    if (needsWork && !workClaimRef.current) workClaimRef.current = host.claimWork()
    else if (!needsWork && workClaimRef.current) { workClaimRef.current(); workClaimRef.current = null }
  }, [host])

  const syncCaptureBody = useCallback(() => {
    const props = propsRef.current
    captureEngineRef.current?.syncMaterialBody(
      gpuRef.current, sourceRef.current, props.finish?.color ?? null, props.exclusive && pageHeldRef.current,
    )
  }, [])

  const materialChanged = useCallback(() => {
    syncCaptureBody()
    reconcileWorkClaim()
    publishStatus()
  }, [syncCaptureBody, reconcileWorkClaim, publishStatus])

  const syncDomHold = useCallback(() => {
    const engine = captureEngineRef.current
    const hold = holdStateRef.current
    if (!captureRoot || !engine || !hold) return
    const heldByPage = pageHeldRef.current
    const nextPres: SurfacePresentation = heldByPage ? 'page' : 'scene'
    const p = propsRef.current
    syncCaptureBody()
    engine.syncSurfaceDomHold({
      phase: crossingRef.current.phase,
      pageHeld: heldByPage,
      exclusive,
      explicitSize: p.explicitSize,
      contentSize: p.size,
      pageNode: p.pageEl,
      liveNode: p.liveRoot,
      captureRoot,
      state: hold,
      source: sourceRef.current,
    })

    if (nextPres !== presentedRef.current) {
      presentedRef.current = nextPres
      const notify = () => {
        if (!mountedRef.current) return
        propsRef.current.onPresentationChange?.(nextPres)
        if (nextPres === 'page' && holdStateRef.current?.video) requestPresentationRef.current?.()
        publishStatus()
      }
      const internal = hostInternals.get(host)
      if (internal) internal.deferPostRender(notify)
      else notify()
    }
  }, [captureRoot, exclusive, host, publishStatus, syncCaptureBody])
  const syncDomHoldRef = useRef(syncDomHold)
  syncDomHoldRef.current = syncDomHold

  const teardownResources = useCallback(() => {
    holdStateRef.current?.video?.enterPage()
    const cleanup = cleanupRef.current
    cleanupRef.current = null
    cleanup?.()
  }, [])

  const releasePageResources = useCallback(() => {
    const idle = () => !inSceneRef.current && crossingRef.current.phase === 'page'
    if (!idle()) return
    const internal = hostInternals.get(host)
    const release = () => { if (idle()) teardownResources() }
    if (internal) internal.deferPostRender(release)
    else release()
  }, [host, teardownResources])

  const ensureResources = useCallback(() => {
    const cr = captureRoot
    const g = gpuRef.current
    if (!cr || !g || cleanupRef.current || !captureAvailable()) return
    const internal = hostInternals.get(host)

    const setupGpu = () => {
      const renderer = host.renderer
      const engine = internal?.engine
      if (!renderer || !engine || g.tex) return
      captureEngineRef.current = engine
      try {
        // Before the read a starting crossing waits on, so that capture holds the page's pixel phase.
        syncPagePhase(sourceRef.current, propsRef.current.placement, propsRef.current.pageEl?.getBoundingClientRect() ?? null, window.devicePixelRatio || 1)
        engine.startSurfaceSlots({
          engine, host, state: g, props: propsRef.current, inScene: inSceneRef.current, source: sourceRef.current,
          crossing: crossingRef, captureRead: askReadRef, syncDomHold: syncDomHoldRef.current, reconcileWork: reconcileWorkClaim, materialChanged,
        })
      } catch (error) {
        teardownResources()
        throw error
      }
      publishStatus()
    }

    const p0 = propsRef.current
    const source = createDomTextureSource(cr, p0.size[0], p0.size[1], {
      scale: resolveInitialScale(p0.resolution, p0.size),
      live: p0.effectiveLive,
    })
    sourceRef.current = source
    dockSourceHost(source, p0.dockEl)
    g.upload.lastPaint = -1
    const unsubPaint = source.subscribePaint(() => {
      const wake = host.claimWork()
      queueMicrotask(wake)
    })

    const unsubReady = host.onReady(setupGpu)

    const token = tokenSeq++
    identityRef.current = surfaceAcquire(identityRef.current, token)
    const acquiredEpoch = identityRef.current.epoch
    readinessRef.current = readinessRegister(readinessRef.current, surfaceId)

    const reg: RegisteredSurface = {
      id: surfaceId,
      pointerEvents: () => propsRef.current.pointerEvents,
      pointerRoute: () => propsRef.current.pointerRoute,
      exclusive: () => propsRef.current.exclusive,
      deformed: () => Boolean(g.geo?.deformed || g.materialSlot?.material.deformsVertices),
      hears: () => crossingDraws(crossingRef.current.phase).gl && !pageHeldRef.current,
      observesKeyLight: () => captureEngineRef.current?.observesKeyLight(g, propsRef.current) ?? true,
      element: () => propsRef.current.liveRoot ?? cr,
      sourceHost: () => sourceRef.current?.host ?? null,
      captureRoot: () => cr,
      pageEl: () => propsRef.current.pageEl,
      size: () => propsRef.current.size,
      radii: () => g.upload.chrome.radii,
      geometry: () => g.geo,
      worldMat: () => worldMatRef.current,
      invWorldMat: () => invWorldMatRef.current,
      onRendererLost() {
        workClaimRef.current?.()
        workClaimRef.current = null
        setFrameClaim(false)
        captureEngineRef.current?.clearSurfaceGpuSlots(g, internal)
        readinessRef.current = readinessReborn(readinessRef.current)
        crossingRef.current = crossingAtRest()
        pageHeldRef.current = true
        syncDomHoldRef.current()
        releasePageResources()
      },
      tick(frame, preReadRect) {
        const src = sourceRef.current
        const engine = internal?.engine
        if (!src || !host.renderer || !engine || !internal) {
          setFrameClaim(false)
          return
        }
        engine.advanceAndTickSurface({
          frame, preReadRect, source: src, state: g, props: propsRef.current, lighting: host.lighting, askRead: askReadRef.current,
          acquiredEpoch, surfaceId, inSceneRef, mountedRef, crossingRef, pageHeldRef, identityRef,
          readinessRef, presentedRef, poseRef, worldMat: worldMatRef.current, invWorldMat: invWorldMatRef.current,
          engine, internal, syncDomHold: syncDomHoldRef.current,
          reconcileWorkClaim, setFrameClaim, teardownResources,
        })
      },
    }

    const unregHost = host.registerSurface(reg)
    cleanupRef.current = () => {
      unregHost()
      unsubReady()
      unsubPaint()
      workClaimRef.current?.()
      workClaimRef.current = null
      setFrameClaim(false)
      readinessRef.current = readinessUnregister(readinessRef.current, surfaceId)
      identityRef.current = surfaceRelease(identityRef.current, token)
      captureEngineRef.current?.clearSurfaceGpuSlots(g, internal)
      captureEngineRef.current?.clearCapturePointerMirror(propsRef.current.liveRoot)
      source.dispose()
      if (sourceRef.current === source) sourceRef.current = null
    }
    setupGpu()
  }, [host, captureRoot, surfaceId, reconcileWorkClaim, setFrameClaim, teardownResources, releasePageResources, publishStatus, materialChanged])

  useIsoEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      teardownResources()
    }
  }, [host, teardownResources])


  useIsoEffect(() => {
    if (Object.is(prevRefreshKeyRef.current, refreshKey)) return
    prevRefreshKeyRef.current = refreshKey
    sourceRef.current?.repaint({ immediate: true })
  }, [refreshKey])

  useIsoEffect(() => {
    if (refresh === 'manual' || effectiveLive || !captureRoot) return
    const refreshSnapshot = () => {
      const hold = holdStateRef.current
      if (hold) captureEngineRef.current?.syncLiftingSnapshot(liveRoot, captureRoot, hold, sourceRef.current)
    }
    return observeSurfaceMutations(
      liveRoot,
      () => !exclusive || !pageHeldRef.current || crossingRef.current.phase !== 'page',
      () => {
        if (holdStateRef.current?.captureSnapshot) {
          refreshSnapshot()
        } else {
          sourceRef.current?.repaint({ immediate: true })
        }
      },
      refreshSnapshot,
    )
  }, [liveRoot, refresh, effectiveLive, exclusive, captureRoot])

  useIsoEffect(() => {
    const targetEl = liveRoot ?? pageEl
    if (size || !targetEl) return
    return observeElementSize(targetEl, (w, h) => {
      setMeasured((cur) => (cur[0] === w && cur[1] === h ? cur : [w, h]))
    })
  }, [liveRoot, pageEl, size])

  useIsoEffect(() => {
    const engine = hostInternals.get(host)?.engine
    const state = gpuRef.current
    if (engine && state && sourceRef.current) {
      engine.updateSurfaceMaterial({ engine, host, state }, propsRef.current, materialChanged)
    } else syncCaptureBody()
  }, [host, exclusive, finish, finishModule, materialFactory, materialProp, uniforms, materialChanged, syncCaptureBody])

  useIsoEffect(() => {
    const engine = hostInternals.get(host)?.engine
    const state = gpuRef.current
    if (!engine || !state || !sourceRef.current) return
    engine.updateSurfaceShadow({ host, state }, shadow, shadowMod, reconcileWorkClaim)
  }, [host, shadow, shadowMod, reconcileWorkClaim])

  const [sizeW, sizeH] = effectiveSize
  const [segX, segY] = segments
  useIsoEffect(() => {
    const engine = hostInternals.get(host)?.engine
    const state = gpuRef.current
    if (!engine || !state) return
    engine.updateSurfaceGeometry({ engine, host, state }, [sizeW, sizeH, segX, segY, bleedX, bleedY])
  }, [host, sizeW, sizeH, segX, segY, bleedX, bleedY])

  useIsoEffect(() => {
    const src = sourceRef.current
    if (!src) return
    const nextScale = resolveInitialScale(resolution, [sizeW, sizeH])
    if (src.scale() !== nextScale) {
      src.setScale(nextScale)
      host.invalidate()
    }
  }, [host, resolution, sizeW, sizeH])

  useIsoEffect(() => {
    const src = sourceRef.current
    if (!src || prevLiveRef.current === effectiveLive) return
    prevLiveRef.current = effectiveLive
    src.setLive(effectiveLive)
    host.invalidate()
  }, [host, effectiveLive])

  useIsoEffect(() => {
    if (!captureRoot) return
    const [w, h] = effectiveSize
    captureRoot.style.width = `${w}px`
    captureRoot.style.height = `${h}px`
    sourceRef.current?.setSize(w, h)
    syncDomHoldRef.current()
  }, [captureRoot, effectiveSize])

  const requestPresentation = useCallback(() => {
    const hold = holdStateRef.current
    const engine = hostInternals.get(host)?.engine
    const refusal = activeInScene && engine
      ? engine.exclusiveContentRefusal(liveRoot, hold, pageHeldRef.current, propsRef.current)
      : exclusive ? 'preparing' : null
    const captureRequested = activeInScene && refusal === null
    if (observesStatus) refusalRef.current = refusal
    inSceneRef.current = captureRequested
    if (captureRequested) ensureResources()
    const src = sourceRef.current
    if (!src) {
      publishStatus()
      return
    }
    const wantGl = captureRequested && Boolean(host.renderer)
    const current = crossingRef.current
    const next = engine?.requestGpuCrossing(current, wantGl, hold) ?? crossingRequest(current, wantGl)
    if (next !== crossingRef.current) {
      crossingRef.current = next
      if (next.phase === 'lifting' || next.phase === 'gl') {
        // Before the read the crossing waits on, so that capture holds the page's pixel phase.
        syncPagePhase(src, propsRef.current.placement, propsRef.current.pageEl?.getBoundingClientRect() ?? null, window.devicePixelRatio || 1)
        askReadRef.current = src.nextRead()
        src.repaint({ immediate: true })
      }
      if (next.phase === 'page') pageHeldRef.current = true
      syncDomHold()
      reconcileWorkClaim()
      host.invalidate()
    }
    releasePageResources()
    publishStatus()
  }, [activeInScene, exclusive, liveRoot, host, ensureResources, releasePageResources, syncDomHold, reconcileWorkClaim, observesStatus, publishStatus])
  requestPresentationRef.current = requestPresentation

  useIsoEffect(requestPresentation, [requestPresentation, resolution, sizeW, sizeH])
  useIsoEffect(() => {
    const hold = holdStateRef.current
    if (!exclusive || !activeInScene || !liveRoot || !captureRoot || !hold || !captureAvailable()) return
    let unobserve: (() => void) | undefined
    const start = () => {
      unobserve?.()
      const engine = hostInternals.get(host)?.engine
      unobserve = engine?.observeExclusiveContent(liveRoot, hold,
        () => requestPresentationRef.current?.(), () => engine.syncLiftingSnapshot(liveRoot, captureRoot, hold, sourceRef.current))
    }
    start()
    const stop = host.onReady(start)
    return () => { stop(); unobserve?.() }
  }, [exclusive, activeInScene, liveRoot, captureRoot, host])

  useIsoEffect(() => {
    dockSourceHost(sourceRef.current, dockEl)
  }, [dockEl])

  const pageSlotStyle = useMemo(() => buildSurfaceSlotStyle(size, bodyColor), [bodyColor, size])
  const rootBoxStyle = useMemo(() => liveRootStyle(size), [size])
  return renderSurfacePortal({
    exclusive, target, captureRoot, pageSlotStyle,
    liveNode: <div ref={setLiveRoot} style={rootBoxStyle}>{children}</div>,
    setDockEl, setPageEl, setBoundaryEl,
  })
}
