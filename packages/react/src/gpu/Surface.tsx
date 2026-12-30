// WebGPU Surface — one retained HTML tree across page and scene.
// The page keeps input until the incoming draw qualifies. The Surface's
// crossing and resource state lives in its runtime (`./surfaceRuntime`); this
// component resolves props, mounts the page and scene slots, and turns prop
// changes into runtime updates (decisions #27 and #29).

import { useCallback, useMemo, useRef, useState } from 'react'
import { SurfaceRoot, SurfaceView, useViewRoot, type SurfaceHTMLProps, type ViewSource } from './SurfaceView'
import { useRevealMember } from './surfaceRevealContext'
import { renderSurfacePortal } from './surfacePortal'
import { holdCopiedNames } from '../primitives/copiedNameHold'
import { usePageTargetAttachment } from '../primitives/pageTarget'
import { observeElementSize } from '../primitives/surface/untransformedBox'
import { finishBody } from '../primitives/surface/surfaceBody'
import { useSurfaceDevicePixelRatio } from '../primitives/surface/surfaceDevicePixelRatio'
import { usePageSlotDeviceGrid } from '../primitives/surface/surfacePageSlotDeviceGrid'
import { SurfacePrewarm, useBuiltAtRest } from './SurfacePrewarm'
import { useHeldByValue } from '../primitives/surface/useHeldByValue'
import { useCopyCounterBalance } from '../primitives/surface/useCopyCounterBalance'
import { materialRefusal, resolveGpuSurfaceStatus, useSurfaceStatusReporter, type SurfaceStatusObservation } from './surfaceStatus'
import { joinPageCards } from '../lib/pageCards'
import { noteBrowserRefusalChange, registerBrowserRefusal } from '../primitives/surface/browserRefusal'
import { hostInternals, useSurfaceGpuHost } from './host'
import { readinessSettled, setParkedHittable } from '@munari/core'
import {
  buildSurfaceSlotStyle, dockSourceHost, liveRootStyle,
  resolveBleed, resolveRenderOrder,
  useIsoLayoutEffect as useIsoEffect, useSurfaceResidency, useSurfaceSourceRoot,
  type SurfaceProps,
} from './surfaceDom'
import { useFinishModule, useSceneShadow } from './surfaceModuleLoaders'
import { observeSurfaceMutations } from './surfaceMutations'
import { useSurfaceTextureHandle } from './surfaceTextureHandle'
import { syncCaptureScale } from './surfaceCaptureScale'
import { createSurfaceRuntime } from './surfaceRuntime'
import type { SurfaceRenderInputs, SurfaceRenderProps, SurfaceRuntime } from './surfaceRuntimeTypes'
import type { SurfaceSegmentAxis } from './surfacePlane'

export type { SurfaceFrameContext, SurfacePose, SurfaceProps, SurfaceRefreshMode } from './surfaceDom'
export type { SurfaceTexture } from './surfaceTextureHandle'

let surfaceSeq = 0

type SurfaceSegments = readonly [SurfaceSegmentAxis, SurfaceSegmentAxis]

/** The `segments` prop, kept while its value holds, so a new array literal reuses the plane. */
function useSegmentsByValue(segments: SurfaceSegments): SurfaceSegments {
  const key = `${String(segments[0])}|${String(segments[1])}`
  const [held, setHeld] = useState({ key, segments })
  if (held.key === key) return held.segments
  setHeld({ key, segments })
  return segments
}

/**
 * An element whose kept copy a Surface draws in place of its own content: an
 * ElementSurface (decisions.md #124). Its element places the Surface.
 */
export interface SurfaceCopyBinding {
  readonly element: HTMLElement
  /** Starts following the element's copy into `liveRoot`, inside `captureRoot`; returns the stop. */
  start<T>(surface: SurfaceRuntime<T>, liveRoot: HTMLDivElement, captureRoot: HTMLDivElement): () => void
}

/**
 * The page nodes a Surface's runtime reads: where it is placed, what its draw
 * hides on the page, and whose chrome the plane draws. An element's copy is
 * placed by the element and hides it only when exclusive; a Surface's own
 * content does all three through its page slot.
 */
function pageNodes(copy: SurfaceCopyBinding | undefined, exclusive: boolean, pageEl: HTMLDivElement | null, liveRoot: HTMLDivElement | null) {
  if (!copy) return { placeEl: pageEl, holdEl: pageEl, chromeEl: liveRoot }
  return { placeEl: copy.element, holdEl: exclusive ? copy.element : null, chromeEl: copy.element }
}

function BasicSurface<TUniforms = Record<string, never>>(props: SurfaceProps<TUniforms>) {
  return useSurfaceView(props)
}

function SurfaceHTML<TUniforms = Record<string, never>>(props: SurfaceHTMLProps<TUniforms>) {
  const { canvasId, inScene, attach, nearby } = useViewRoot()
  return useSurfaceView({ ...props, canvasId, inScene, pointerRoute: 'relay' }, undefined, attach, nearby)
}

export const Surface = /* @__PURE__ */ Object.assign(BasicSurface, { Root: SurfaceRoot, HTML: SurfaceHTML, View: SurfaceView, Prewarm: SurfacePrewarm })

/** A Surface's whole render: its own content, or with `copy`, an element's kept copy. */
export function useSurfaceView<TUniforms = Record<string, never>>({
  canvasId = '', inScene = true, exclusive = true, target, size, resolution = 'auto', refresh = 'auto', liveFallback = 'freeze',
  refreshKey, pointerEvents = 'geometry', pointerRoute = 'auto', placement = 'match-dom', segments = [1, 1], pixelSnap = false,
  bleed, renderOrder: renderOrderProp, shadow: shadowProp, finish, edgeLight: edgeLightProp, material: materialProp, uniforms, materialFactory, onFrame, textureRef, drawInScene = true,
  onPresentationChange, onStatusChange, children,
}: SurfaceProps<TUniforms>, copy?: SurfaceCopyBinding, attach?: (source: ViewSource) => () => void, viewNearby = false) {
  const host = useSurfaceGpuHost(canvasId)
  const [pageEl, setPageEl] = useState<HTMLDivElement | null>(null)
  usePageSlotDeviceGrid(pageEl)
  const [boundaryEl, setBoundaryEl] = useState<HTMLDivElement | null>(null)
  const [dockEl, setDockEl] = useState<HTMLDivElement | null>(null)
  const [liveRoot, setLiveRoot] = useState<HTMLDivElement | null>(null)
  const captureRoot = useSurfaceSourceRoot()

  usePageTargetAttachment(exclusive ? target : undefined, boundaryEl, pageEl, false)

  const finishModule = useFinishModule(Boolean(finish))
  const finishUnavailable = finishModule === 'unavailable'
  const finishMod = finishUnavailable ? null : finishModule
  const [shadow, shadowMod] = useSceneShadow(shadowProp, drawInScene)
  const [bleedX, bleedY] = resolveBleed(bleed)
  const heldSegments = useSegmentsByValue(segments)
  const edgeLight = useHeldByValue(edgeLightProp)
  const renderOrder = resolveRenderOrder(renderOrderProp)
  const [measured, setMeasured] = useState<readonly [number, number]>(() => size ?? [320, 180])
  const effectiveSize: readonly [number, number] = size ?? measured
  const { placeEl, holdEl, chromeEl } = pageNodes(copy, exclusive, pageEl, liveRoot)
  const [member, notifyStatus] = useRevealMember(host, placeEl, onStatusChange, drawInScene)
  const observesStatus = Boolean(notifyStatus)
  const { effectiveLive, activeInScene, residencyReason, sleepsFarAway } = useSurfaceResidency(
    host, inScene, exclusive, placement, placeEl, refresh, liveFallback, observesStatus, viewNearby,
  )
  const props: SurfaceRenderProps<TUniforms> = {
    size: effectiveSize, explicitSize: size, exclusive, finish, edgeLight, finishMod, finishUnavailable, uniforms, onFrame,
    onPresentationChange, pointerEvents, pointerRoute, placement, pixelSnap, bleed: [bleedX, bleedY] as const,
    shadow, shadowMod, resolution, pageEl, placeEl, holdEl, chromeEl, dockEl, liveRoot, materialFactory, materialProp,
    effectiveLive, sleepsFarAway, segments: heldSegments, member, drawInScene, renderOrder,
  }
  const inputs: SurfaceRenderInputs<TUniforms> = { host, captureRoot, activeInScene, observesStatus, props }
  const [surface] = useState(() => createSurfaceRuntime(`gpu-surface-${surfaceSeq++}`, inputs))
  const prevLiveRef = useRef(effectiveLive)
  const prevRenderOrderRef = useRef(renderOrder)
  const prevRefreshKeyRef = useRef(refreshKey)

  const readStatus = useCallback((): SurfaceStatusObservation => {
    const restsOnPage = surface.pageHeld && surface.resting && surface.crossing.phase === 'gl'
    return {
      requested: inScene,
      presentation: surface.presentation(),
      sceneReady: readinessSettled(surface.readiness),
      isTransitioning: !restsOnPage && surface.transitioning(),
      refusal: surface.refusal,
      residency: restsOnPage ? 'offscreen' : residencyReason,
      renderer: hostInternals.get(host)?.rendererStatus ?? 'canvas-missing',
      materialRefusal: materialRefusal(surface.gpu, finishUnavailable),
      copyBehind: !restsOnPage && (surface.copy?.behind ?? false),
      directMediaActive: Boolean(surface.hold.directMedia || surface.hold.directMediaPending),
    }
  }, [surface, host, inScene, residencyReason, finishUnavailable])
  const { schedule: publishStatus, deliver: deliverStatus } = useSurfaceStatusReporter(readStatus, notifyStatus)
  // A render React discards, such as a suspended transition's, must not reach the runtime.
  useIsoEffect(() => {
    surface.inputs = inputs
    surface.publishStatus = () => {
      publishStatus()
      noteBrowserRefusalChange()
    }
    surface.deliverStatus = deliverStatus
  })

  // The renderer's status reaches a Surface only by re-rendering it, which gives readStatus a new identity.
  const readStatusRef = useRef(readStatus)
  useIsoEffect(() => {
    readStatusRef.current = readStatus
    noteBrowserRefusalChange()
  }, [readStatus])
  useIsoEffect(() => registerBrowserRefusal(() => resolveGpuSurfaceStatus(readStatusRef.current()).reason), [])

  // Declared before the host effect: on unmount React runs this cleanup
  // first, so leaveHost knows the content leaves the document too.
  useIsoEffect(() => {
    surface.onPage = true
    return () => { surface.onPage = false }
  }, [surface])

  useIsoEffect(() => {
    surface.mounted = true
    surface.reportPresentation()
    return () => {
      surface.mounted = false
      surface.leaveHost()
    }
  }, [surface, host])

  useIsoEffect(() => {
    if (captureRoot && liveRoot) return attach?.({ runtime: surface, host, captureRoot, root: liveRoot })
  }, [surface, captureRoot, liveRoot, host, attach])

  useIsoEffect(() => {
    if (!copy || !liveRoot || !captureRoot) return
    return copy.start(surface, liveRoot, captureRoot)
  }, [copy, surface, liveRoot, captureRoot])

  useIsoEffect(() => {
    surface.syncDomHold()
  }, [surface, holdEl, exclusive])

  useIsoEffect(() => {
    if (!placeEl) return
    return joinPageCards({
      element: placeEl,
      owner: surface.id,
      canvas: () => host.canvas,
      covers: (glowOrder) => surface.props.renderOrder >= glowOrder || surface.gpu.materialSlot?.material.needsBackdrop === true,
    })
  }, [surface, host, placeEl])

  useIsoEffect(() => {
    if (Object.is(prevRefreshKeyRef.current, refreshKey)) return
    prevRefreshKeyRef.current = refreshKey
    surface.source?.repaint({ immediate: true })
  }, [surface, refreshKey])

  useIsoEffect(() => {
    if (refresh === 'manual' || effectiveLive || !captureRoot) return
    const refreshSnapshot = () => {
      surface.engine?.syncLiftingSnapshot(liveRoot, captureRoot, surface.hold, surface.source)
    }
    return observeSurfaceMutations(
      liveRoot,
      () => !exclusive || !surface.pageHeld || surface.crossing.phase !== 'page',
      () => {
        if (surface.hold.directMedia) return
        if (surface.hold.captureSnapshot) {
          refreshSnapshot()
        } else {
          surface.source?.repaint({ immediate: true })
        }
      },
      refreshSnapshot,
    )
  }, [surface, liveRoot, refresh, effectiveLive, exclusive, captureRoot])

  useIsoEffect(() => {
    const targetEl = liveRoot ?? pageEl
    if (size || !targetEl) return
    return observeElementSize(targetEl, (w, h) => {
      setMeasured((cur) => (cur[0] === w && cur[1] === h ? cur : [w, h]))
    })
  }, [liveRoot, pageEl, size])

  // The page slot is pinned while the HTML is in the scene. Its containing
  // block still follows the page, even when the only draws are views.
  useIsoEffect(() => {
    const container = pageEl?.parentElement
    if (!attach || size || !container) return
    return observeElementSize(container, width => {
      if (surface.pageHeld) return
      setMeasured(current => current[0] === width ? current : [width, current[1]])
    })
  }, [surface, attach, pageEl, size])

  useIsoEffect(() => {
    const engine = hostInternals.get(host)?.engine
    if (engine && surface.source && drawInScene) {
      engine.updateSurfaceMaterial({ engine, host, state: surface.gpu }, surface.inputs.props, surface.materialChanged)
    } else {
      if (engine && !drawInScene) engine.releaseSurfaceMaterial(surface.gpu, hostInternals.get(host))
      surface.syncCaptureBody()
      surface.reconcileWorkClaim()
      engine?.syncSurfacePad(surface)
    }
  }, [surface, host, exclusive, finish, finishModule, materialFactory, materialProp, uniforms, publishStatus, drawInScene, textureRef])

  useIsoEffect(() => {
    const engine = hostInternals.get(host)?.engine
    if (!engine || !surface.source) return
    engine.updateSurfaceShadow({ host, state: surface.gpu }, shadow, shadowMod, surface.reconcileWorkClaim)
    engine.syncSurfacePad(surface)
  }, [surface, host, shadow, shadowMod])

  useIsoEffect(() => {
    const engine = hostInternals.get(host)?.engine
    const lit = edgeLight !== undefined || surface.gpu.edgeLight !== null
    if (!engine || !surface.source || !lit) return
    engine.syncSurfaceEdgeLight(surface)
    host.invalidate()
  }, [surface, host, edgeLight, drawInScene])

  const [sizeW, sizeH] = effectiveSize
  // Dropping `size` clears the page slot's own width and height, which only the hold can pin again.
  const sizeExplicit = size !== undefined
  const devicePixelRatio = useSurfaceDevicePixelRatio()
  useIsoEffect(() => {
    const engine = hostInternals.get(host)?.engine
    if (!engine) return
    engine.updateSurfaceGeometry(surface)
  }, [surface, host, sizeW, sizeH, heldSegments, bleedX, bleedY])

  useIsoEffect(() => {
    syncCaptureScale(surface.source, host, { resolution, size: [sizeW, sizeH], placeEl: surface.props.placeEl }, devicePixelRatio)
  }, [surface, host, resolution, sizeW, sizeH, devicePixelRatio])

  useIsoEffect(() => {
    const src = surface.source
    if (!src || prevLiveRef.current === effectiveLive) return
    prevLiveRef.current = effectiveLive
    src.setLive(effectiveLive)
    host.invalidate()
  }, [surface, host, effectiveLive])

  useIsoEffect(() => {
    if (!captureRoot || copy) return
    captureRoot.style.width = `${sizeW}px`
    captureRoot.style.height = `${sizeH}px`
    surface.source?.setSize(sizeW, sizeH)
    surface.syncDomHold()
  }, [surface, captureRoot, sizeW, sizeH, sizeExplicit, copy])

  useBuiltAtRest(host, {
    finish, material: materialProp, materialFactory, shadow, edgeLight, onFrame, segments: heldSegments,
    inScene, drawInScene, isFar: residencyReason === 'offscreen', chromeEl,
  })

  // Before the lift this commit may start, so a Surface that rested at the page lifts once, in its new mode.
  const drewInSceneRef = useRef(drawInScene)
  useIsoEffect(() => {
    const drawModeChanged = drewInSceneRef.current !== drawInScene
    drewInSceneRef.current = drawInScene
    if (drawModeChanged) surface.restartFromPage()
  }, [surface, drawInScene])

  // At mount, so the code that styles a copy by id and name has loaded before a lift needs it.
  useIsoEffect(() => {
    if (copy || !exclusive || !liveRoot) return
    const names = holdCopiedNames(liveRoot, () => {
      if (captureRoot) surface.engine?.syncLiftingSnapshot(liveRoot, captureRoot, surface.hold, surface.source)
      surface.requestPresentation()
    })
    surface.hold.names = names
    names.update()
    return () => {
      surface.hold.names = null
      names.release()
    }
  }, [surface, copy, exclusive, liveRoot, captureRoot])

  useIsoEffect(() => {
    surface.requestPresentation()
  }, [surface, activeInScene, exclusive, drawInScene, liveRoot, host, captureRoot, observesStatus, publishStatus, resolution, sizeW, sizeH])

  useIsoEffect(() => {
    if (copy || !exclusive || !activeInScene || !liveRoot || !captureRoot) return
    let unobserve: (() => void) | undefined
    const start = () => {
      unobserve?.()
      const engine = hostInternals.get(host)?.engine
      unobserve = engine?.observeExclusiveContent(liveRoot, surface.hold,
        () => surface.requestPresentation(), () => engine.syncLiftingSnapshot(liveRoot, captureRoot, surface.hold, surface.source))
    }
    start()
    const stop = host.onReady(start)
    return () => { stop(); unobserve?.() }
  }, [surface, copy, exclusive, activeInScene, liveRoot, captureRoot, host])

  useIsoEffect(() => {
    if (prevRenderOrderRef.current === renderOrder) return
    prevRenderOrderRef.current = renderOrder
    host.invalidate()
  }, [host, renderOrder])

  useIsoEffect(() => {
    dockSourceHost(surface.source, dockEl)
  }, [surface, dockEl])

  useCopyCounterBalance(dockEl, captureRoot, liveRoot, !copy)

  useIsoEffect(() => {
    if (surface.source) setParkedHittable(surface.source.element, pointerEvents !== 'none')
    host.invalidate()
  }, [host, surface, pointerEvents])

  const readTexture = useCallback(() => surface.gpu.tex, [surface])
  const readSize = useCallback(() => surface.source?.size() ?? null, [surface])
  const readScale = useCallback(() => surface.source?.rasterScale() ?? null, [surface])
  const presentedBySampling = useCallback(() => (surface.props.drawInScene ? null : surface.recordSampledDraw), [surface])
  useSurfaceTextureHandle(textureRef, host, readTexture, readSize, readScale, presentedBySampling)

  const pageSlotStyle = useMemo(() => buildSurfaceSlotStyle(size, finishBody(finish)), [finish, size])
  const rootBoxStyle = useMemo(() => liveRootStyle(size), [size])
  return renderSurfacePortal({
    pageSlot: exclusive && !copy, target, captureRoot, pageSlotStyle,
    liveNode: <div ref={setLiveRoot} style={rootBoxStyle}>{children}</div>,
    setDockEl, setPageEl, setBoundaryEl,
  })
}
