// WebGPU Surface — one retained HTML tree across page and scene.
// The page keeps input until the incoming draw qualifies. An idle Surface
// allocates no capture source. The deferred GPU engine owns the DOM handoff
// and the host delivers presentation callbacks after the draw (decisions #27 and #29).

import { use, useCallback, useMemo, useRef, useState } from 'react'
import { renderSurfacePortal } from './surfacePortal'
import {
  captureAvailable, createDomTextureSource, crossingAtRest, crossingDraws,
  crossingRequest, readinessAtBirth, readinessReborn, readinessRegister,
  readinessUnregister, surfaceAcquire, surfaceRelease, surfaceUnclaimed,
  type CrossingState, type DomTextureSource, type SurfaceIdentity, type SurfaceReadiness,
} from '@munari/core'
import { usePageTargetAttachment } from '../primitives/pageTarget'
import type { GpuEngine } from './gpuEngine'
import { mat4Identity, type Mat4 } from './math'
import { GpuHostContext, getOrCreateGpuHost, hostInternals, type RegisteredSurface } from './host'
import {
  buildSurfaceSlotStyle, dockSourceHost, liveRootStyle,
  observeElementSize, observeSurfaceMutations, resolveBleed, resolveInitialScale, resolveSurfaceViewFormat,
  useCaptureRoot, useFinishModule, useIsoLayoutEffect as useIsoEffect, useShadowModule, useSurfaceResidency, writeCaptureBodyColor,
  type SurfacePose, type SurfacePresentation, type SurfaceProps,
} from './surfaceDom'
import {
  clearSurfaceGpuSlots, createSurfaceGpuState, createSurfaceHoldState, needsSurfaceWorkClaim,
  type SurfaceGpuState, type SurfaceHoldState,
} from './surfaceResources'

export type { GpuViewport, SurfaceFrameContext, SurfacePose, SurfacePresentation, SurfaceProps, SurfaceRefreshMode } from './surfaceDom'

let surfaceSeq = 0
let tokenSeq = 1

export function Surface<TUniforms = Record<string, never>>({
  canvasId = '', inScene = true, exclusive = true, target, size, resolution = 'auto', refresh = 'auto', liveFallback = 'freeze',
  refreshKey, pointerEvents = 'geometry', pointerRoute = 'relay', placement = 'match-dom', segments = [1, 1], pixelSnap = false,
  bleed, shadow, finish, material: materialProp, uniforms, materialFactory, onFrame, onPresentationChange, children,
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

  const finishMod = useFinishModule(Boolean(finish))
  const shadowMod = useShadowModule(Boolean(shadow))
  const [bleedX, bleedY] = resolveBleed(bleed)
  const [measured, setMeasured] = useState<readonly [number, number]>(() => size ?? [320, 180])
  const effectiveSize: readonly [number, number] = size ?? measured
  const viewFmt = resolveSurfaceViewFormat(finish, materialFactory, materialProp)
  const { effectiveLive, activeInScene } = useSurfaceResidency(
    host, inScene, exclusive, placement, pageEl, refresh, liveFallback,
  )
  const inSceneRef = useRef(false)
  const requestPresentationRef = useRef<(() => void) | null>(null)
  const renderProps = {
    size: effectiveSize, explicitSize: size, exclusive, finish, finishMod, uniforms, onFrame,
    onPresentationChange, pointerEvents, pointerRoute, placement, pixelSnap, bleed: [bleedX, bleedY] as const,
    shadow, shadowMod, viewFmt, resolution, pageEl, dockEl, liveRoot, materialFactory, materialProp,
    effectiveLive, segments,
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
  const worldMatRef = useRef<Mat4>(mat4Identity())
  const invWorldMatRef = useRef<Mat4>(mat4Identity())
  const poseRef = useRef<SurfacePose>({ x: 0, y: 0, z: 0 })
  const deformedRef = useRef(false)
  const holdStateRef = useRef<SurfaceHoldState | null>(null)
  holdStateRef.current ??= createSurfaceHoldState()
  const cleanupRef = useRef<(() => void) | null>(null)
  const bodyColor = finish?.color ?? null

  const setFrameClaim = useCallback((active: boolean) => {
    if (active && !frameClaimRef.current) frameClaimRef.current = host.claimWork()
    else if (!active && frameClaimRef.current) { frameClaimRef.current(); frameClaimRef.current = null }
  }, [host])

  const reconcileWorkClaim = useCallback(() => {
    const g = gpuRef.current!
    const needsWork =
      Boolean(sourceRef.current) &&
      needsSurfaceWorkClaim(
        crossingRef.current,
        g.upload.extraUploads,
        g.mat,
        Boolean(propsRef.current.shadow),
        Boolean(g.shadow?.isReady()),
      )
    if (needsWork && !workClaimRef.current) workClaimRef.current = host.claimWork()
    else if (!needsWork && workClaimRef.current) { workClaimRef.current(); workClaimRef.current = null }
  }, [host])

  const syncDomHold = useCallback(() => {
    const engine = captureEngineRef.current
    const hold = holdStateRef.current
    if (!captureRoot || !engine || !hold) return
    const heldByPage = pageHeldRef.current
    const nextPres: SurfacePresentation = heldByPage ? 'page' : 'scene'
    const p = propsRef.current
    engine.syncSurfaceDomHold({
      phase: crossingRef.current.phase,
      pageHeld: heldByPage,
      exclusive,
      explicitSize: p.explicitSize,
      pageNode: p.pageEl,
      liveNode: p.liveRoot,
      captureRoot,
      finishColor: p.finish?.color ?? null,
      state: hold,
      source: sourceRef.current,
    })

    if (nextPres !== presentedRef.current) {
      presentedRef.current = nextPres
      const notify = () => {
        if (!mountedRef.current) return
        propsRef.current.onPresentationChange?.(nextPres)
        if (nextPres === 'page' && holdStateRef.current?.video) requestPresentationRef.current?.()
      }
      const internal = hostInternals.get(host)
      if (internal) internal.deferPostRender(notify)
      else notify()
    }
  }, [captureRoot, exclusive, host])
  const syncDomHoldRef = useRef(syncDomHold)
  syncDomHoldRef.current = syncDomHold

  const teardownResources = useCallback(() => {
    holdStateRef.current?.video?.enterPage()
    if (!cleanupRef.current) return
    cleanupRef.current()
    cleanupRef.current = null
  }, [])

  const ensureResources = useCallback(() => {
    const cr = captureRoot
    if (!cr || cleanupRef.current || !captureAvailable()) return
    const internal = hostInternals.get(host)

    const setupGpu = () => {
      const renderer = host.renderer
      const engine = internal?.engine
      const g = gpuRef.current!
      if (!renderer || !engine || g.tex) return
      captureEngineRef.current = engine
      const p = propsRef.current
      engine.populateSurfaceGpuSlots({
        state: g, renderer, engine, size: p.size, segments: p.segments, bleed: p.bleed,
        shadow: p.shadow, shadowMod: p.shadowMod, finish: p.finish,
        finishMod: p.finishMod, materialFactory: p.materialFactory, materialProp: p.materialProp,
        uniforms: p.uniforms, invalidate: () => host.invalidate(),
        onReadyChange: () => { host.invalidate(); reconcileWorkClaim() },
      })
      const nextCrossing = crossingRequest(crossingRef.current, inSceneRef.current)
      if (nextCrossing !== crossingRef.current) {
        crossingRef.current = nextCrossing
        if (nextCrossing.phase === 'lifting' && sourceRef.current) {
          askReadRef.current = sourceRef.current.nextRead()
          sourceRef.current.repaint({ immediate: true })
        }
        syncDomHoldRef.current()
        reconcileWorkClaim()
      }
      host.invalidate()
    }

    const g = gpuRef.current!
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
      host.invalidate()
      queueMicrotask(wake)
    })

    setupGpu()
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
      deformed: () => deformedRef.current || Boolean(g.mat?.deformsVertices),
      hears: () => crossingDraws(crossingRef.current.phase).gl && !pageHeldRef.current,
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
        clearSurfaceGpuSlots(g, internal)
        readinessRef.current = readinessReborn(readinessRef.current)
        crossingRef.current = crossingAtRest()
        pageHeldRef.current = true
        syncDomHoldRef.current()
        internal?.deferPostRender(() => {
          if (!inSceneRef.current && crossingRef.current.phase === 'page') teardownResources()
        })
      },
      tick(dtMs, elapsedMs, viewport, preReadRect) {
        const src = sourceRef.current
        const engine = internal?.engine
        if (!src || !host.renderer || !engine || !internal) {
          setFrameClaim(false)
          return null
        }
        const p = propsRef.current
        return engine.advanceAndTickSurface({
          dtMs, elapsedMs, viewport, preReadRect, src, g, resolution: p.resolution, liveRoot: p.liveRoot,
          pageEl: p.pageEl, size: p.size, bleed: p.bleed,
          placement: p.placement, pixelSnap: p.pixelSnap, lighting: host.lighting,
          viewFmt: p.viewFmt, hasShadow: Boolean(p.shadow), askRead: askReadRef.current,
          acquiredEpoch, surfaceId, inSceneRef, mountedRef, crossingRef, pageHeldRef, identityRef,
          readinessRef, presentedRef, poseRef, worldMat: worldMatRef.current, invWorldMat: invWorldMatRef.current,
          deformedRef, engine, internal, onFrame: p.onFrame, syncDomHold: syncDomHoldRef.current,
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
      clearSurfaceGpuSlots(g, internal)
      captureEngineRef.current?.clearCapturePointerMirror(propsRef.current.liveRoot)
      source.dispose()
      if (sourceRef.current === source) sourceRef.current = null
    }
  }, [host, captureRoot, surfaceId, reconcileWorkClaim, setFrameClaim, teardownResources])

  useIsoEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      teardownResources()
    }
  }, [host, teardownResources])

  useIsoEffect(() => {
    if (!captureRoot) return
    const shownAsPage = exclusive && pageHeldRef.current
    writeCaptureBodyColor(captureRoot, finish?.color ?? null, shownAsPage, sourceRef.current)
  }, [captureRoot, finish, exclusive])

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
    const renderer = host.renderer
    const engine = hostInternals.get(host)?.engine
    const g = gpuRef.current!
    if (!renderer || !engine || !sourceRef.current) return
    const cacheBox = { current: g.manifestCache }
    const effectiveFactory = engine.resolveSurfaceFactory(engine, materialFactory, materialProp, cacheBox)
    g.manifestCache = cacheBox.current
    const next = engine.syncSurfaceMaterialSlot({
      renderer, curMat: g.mat, active: g.activeMat, finish, finishMod,
      effectiveFactory, uniforms, invalidate: () => host.invalidate(),
    })
    g.mat = next.mat
    g.activeMat = next.active
    if (g.shadow && g.mat) {
      g.shadow.prewarmDeformed(g.mat, g.geo)
      void g.mat.ready.then(() => {
        g.shadow?.prewarmDeformed(g.mat, g.geo)
        reconcileWorkClaim()
      }, reconcileWorkClaim)
    }
    reconcileWorkClaim()
  }, [host, finish, finishMod, materialFactory, materialProp, uniforms, reconcileWorkClaim])

  useIsoEffect(() => {
    const renderer = host.renderer
    const engine = hostInternals.get(host)?.engine
    const g = gpuRef.current!
    if (!renderer || !engine || !sourceRef.current) return
    const onShadowUpdate = () => {
      host.invalidate()
      reconcileWorkClaim()
    }
    g.shadow = engine.syncSurfaceShadowHandle(g.shadow, renderer, shadow, shadowMod, onShadowUpdate)
    g.shadow?.prewarmDeformed(g.mat, g.geo)
    reconcileWorkClaim()
  }, [host, shadow, shadowMod, reconcileWorkClaim])

  const [sizeW, sizeH] = effectiveSize
  const [segX, segY] = segments

  useIsoEffect(() => {
    const renderer = host.renderer
    const engine = hostInternals.get(host)?.engine
    const g = gpuRef.current!
    if (!renderer || !engine) return
    const geoBox = { current: g.geo }
    const metaBox = { current: g.geoMeta }
    if (engine.syncSurfaceGeometrySize(engine, renderer, geoBox, metaBox, { w: sizeW, h: sizeH, sx: segX, sy: segY, bx: bleedX, by: bleedY })) {
      g.geo = geoBox.current
      g.geoMeta = metaBox.current
      host.invalidate()
    }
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
  }, [captureRoot, effectiveSize])

  const requestPresentation = useCallback(() => {
    const hold = holdStateRef.current
    const engine = hostInternals.get(host)?.engine
    const captureRequested = activeInScene && (engine?.canCaptureExclusiveContent(liveRoot, hold, pageHeldRef.current, propsRef.current) ?? !exclusive)
    inSceneRef.current = captureRequested
    if (captureRequested) ensureResources()
    const src = sourceRef.current
    if (!src) return
    const wantGl = captureRequested && Boolean(host.renderer)
    const current = crossingRef.current
    const next = engine?.requestGpuCrossing(current, wantGl, hold) ?? crossingRequest(current, wantGl)
    if (next !== crossingRef.current) {
      crossingRef.current = next
      if (next.phase === 'lifting' || next.phase === 'gl') {
        askReadRef.current = src.nextRead()
        src.repaint({ immediate: true })
      }
      if (next.phase === 'page') pageHeldRef.current = true
      syncDomHold()
      reconcileWorkClaim()
      host.invalidate()
    }
    if (!captureRequested && crossingRef.current.phase === 'page') {
      const internal = hostInternals.get(host)
      if (internal) {
        internal.deferPostRender(() => {
          if (!inSceneRef.current && crossingRef.current.phase === 'page') teardownResources()
        })
      } else {
        teardownResources()
      }
    }
  }, [activeInScene, exclusive, liveRoot, host, ensureResources, teardownResources, syncDomHold, reconcileWorkClaim])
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
