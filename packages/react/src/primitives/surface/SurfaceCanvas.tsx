// <SurfaceCanvas> — an R3F Canvas that also hosts DOM sources.
//
// The law: the Canvas is shared, so nothing about it may be moved on behalf
// of ONE Surface. Canvas opacity, visibility, and pointer-events belong to
// the host, because several independent handoffs composite here at once and
// hiding the canvas to warm one of them takes every other Surface's pixels
// off screen with it (the shared-Canvas warm-up law). A Surface warms by
// drawing write-free instead, which is a per-object property.
//
// The fault that produced the reference-counted scheduler, 2026-08-16: a
// boolean `busy` flag on a `frameloop="demand"` Canvas let the first
// Surface to settle write `false` while a second was still warming. The
// second never presented, its handoff hung in `lifting` forever, and the
// page it was lifting from stayed visible under a canvas that had stopped
// drawing. Claims are counted; the caller's idle mode returns when the last
// one is released.
//
// Ownership: this component owns renderer creation and scheduling, both
// registration directions, renderer loss, and cleanup. It owns nothing about
// what is drawn — camera, lights, controls, post-processing, and every scene
// child stay the caller's.
//
// The renderer is Three's WebGPURenderer, which falls back to WebGL 2. Its
// default draws the frame into a linear target and converts it in a final
// pass that unpremultiplies, so light added over transparent pixels is lost
// and overlaps blend in linear space. Frames for the canvas therefore go
// through Three's DirectRenderPipeline, which draws to the canvas and
// converts each fragment, as WebGL did (decisions.md #72). Renderer tone
// mapping stays off so HTML keeps its source colors; a scene that wants tone
// mapping applies it in its own materials (decisions.md #69).
//
// A lost GPU ends the renderer for good on both backends, so the host
// remounts the Canvas with a new one, unless the replacement is lost too
// soon after it was created (decisions.md #73).
//
// A renderer that could not start, or that the host stopped replacing, is
// a refusal under every `softwareRendering` value: the canvas reports it to
// <Loading> as unavailable, to its Surfaces as their reason, and to the
// page's browser refusal (decisions.md #82, #130).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, type CanvasProps } from '@react-three/fiber'
import { PCFShadowMap } from 'three'
import {
  createSurfaceHost,
  mountSurfaceHost,
  type SurfaceHost,
} from './surfaceHostRegistry'
import { surfaceCanvasCamera } from './surfaceCanvasCamera'
import { useSurfaceDevicePixelRatio } from './surfaceDevicePixelRatio'
import {
  surfaceCanvasPixelRatio,
  surfaceQualityRenderScale,
} from './surfacePixelDensity'
import { useLatest } from '../useLatest'
import { runCallback } from './runCallback'
import { SurfaceHostScope } from './surfaceHostScope'
import { SurfaceInwardPresenters, SurfaceOutwardSources, SurfacePointerBridge } from './surfaceHostChildren'
import { isDevelopmentRuntime } from '../../lib/developmentRuntime'
import { RendererStartBoundary } from './surfaceRendererStart'
export { surfaceTextureLimit } from './surfaceTextureLimit'
import { createSurfaceRenderer, startSurfaceRenderer } from './surfaceRendererFactory'
export { startSurfaceRenderer }
import type { SurfaceRefusalCode } from './surfaceStatus'
import { noteBrowserRefusalChange, registerBrowserRefusal } from './browserRefusal'
import { FinishRigProvider } from './finishLoader'
import { useCanvasLoading } from './surfaceCanvasLoading'
import { SurfaceHostBridge } from './surfaceHostBridge'
import { SurfaceRendererFrames } from './surfaceRendererFrames'
import { RESERVED_STYLE, type SurfaceCanvasProps } from './surfaceCanvasProps'
export type { SurfaceCanvasProps, SurfaceCanvasStyle } from './surfaceCanvasProps'

// A replacement renderer lost sooner than this after it was created is not
// replaced again, so a GPU that fails on every frame stops after one retry
// (decisions.md #73).
const REPEATED_LOSS_MS = 10_000

export function SurfaceCanvas({
  id,
  children,
  style,
  fallback,
  frameloop = 'demand',
  dpr,
  resize,
  onCreated,
  gl,
  pointerMode = 'scene',
  onRendererLost,
  shadows,
  lighting = 'studio',
  quality = 'high',
  softwareRendering = 'page',
  camera,
  orthographic,
  ...canvasProps
}: SurfaceCanvasProps) {
  const candidate = useMemo(() => createSurfaceHost(id), [id])
  const [mounted, setMounted] = useState<{
    readonly candidate: SurfaceHost
    readonly host: SurfaceHost
  }>(() => ({ candidate, host: candidate }))
  // An id change mints a new candidate before its mount effect runs. Do not
  // render one commit through the previous id's host while state catches up.
  const host = mounted.candidate === candidate ? mounted.host : candidate
  const [rendererLost, setRendererLost] = useState(false)
  const [rendererMount, setRendererMount] = useState(0)
  // Keyed by the start it belongs to, so a new start (a changed
  // `softwareRendering` or a replacement) begins unrefused.
  const startKey = `${rendererMount}-${softwareRendering}`
  const [refusal, setRefusal] = useState<{ readonly startKey: string; readonly reason: SurfaceRefusalCode } | null>(null)
  const unavailableReason = refusal?.startKey === startKey ? refusal.reason : null
  const [created, setCreated] = useState(false)
  const [displayScale, setDisplayScale] = useState(1)
  const nativeDpr=useSurfaceDevicePixelRatio()
  const requestedRenderScale = surfaceQualityRenderScale(quality)
  const drawingDpr = surfaceCanvasPixelRatio(dpr, nativeDpr, displayScale, requestedRenderScale ?? 1)
  const invalidQuality = requestedRenderScale === null ? JSON.stringify(quality) : null
  const onRefused = useCallback((reason: SurfaceRefusalCode) => setRefusal({ startKey, reason }), [startKey])
  // A Canvas mount keeps the first renderer it resolves and ignores a later
  // `gl`, so a new renderer after a loss is a new Canvas mount.
  const renderer = useMemo(
    () => createSurfaceRenderer(gl, softwareRendering),
    [gl, softwareRendering],
  )
  // Fiber sets PCFSoftShadowMap for any boolean, false included. Three then
  // warns on the first render and draws PCFShadowMap.
  const fiberShadows = useMemo(
    () =>
      shadows === undefined || shadows === true || shadows === false
        ? { enabled: shadows === true, type: PCFShadowMap }
        : shadows,
    [shadows],
  )
  const replacement = useRef<{ readonly createdAt: number } | null>(null)

  useEffect(() => {
    host.setUnavailableReason(unavailableReason)
    return () => host.setUnavailableReason(null)
  }, [host, unavailableReason])

  // A canvas may draw captures with no Surface (useElementCapture), so it
  // reports its own refusal to the page as well as through its Surfaces.
  const unavailableRef = useLatest(unavailableReason)
  useEffect(() => registerBrowserRefusal(() => unavailableRef.current), [unavailableRef])
  useEffect(noteBrowserRefusalChange, [unavailableReason])

  const drawReport = useCanvasLoading(id, created, rendererLost, unavailableReason)

  useEffect(() => {
    const mount = mountSurfaceHost(candidate)
    setMounted({ candidate, host: mount.host })
    return () => {
      mount.release()
    }
  }, [candidate])

  useEffect(() => {
    if (!isDevelopmentRuntime() || !style) return
    // SAFETY: the reserved fields are exactly what `SurfaceCanvasStyle`
    // omits, so the declared type cannot index them. A spread style object
    // can still carry one at runtime, which is the case this check exists
    // for, and reading it through the full CSS shape is how to see it.
    const authored = style as React.CSSProperties
    const reserved = RESERVED_STYLE.filter((field) => authored[field] !== undefined)
    if (reserved.length === 0) return
    import('./surfaceCanvasDiagnostics')
      .then((diagnostics) => { for (const field of reserved) diagnostics.reportReservedStyle(id, field) })
      .catch(reportError)
  }, [style, id])

  useEffect(() => {
    if (!isDevelopmentRuntime() || invalidQuality === null) return
    import('./surfaceCanvasDiagnostics').then((diagnostics) => diagnostics.reportInvalidQuality(id, invalidQuality)).catch(reportError)
  }, [invalidQuality, id])

  // Chained, not replaced: the host needs the store the moment it exists,
  // and a caller's own onCreated (renderer configuration, shadow setup)
  // must still run — after ours, so it has the last word over anything the
  // host touched.
  const handleCreated = useCallback<NonNullable<CanvasProps['onCreated']>>(
    (state) => {
      setCreated(true)
      setRendererLost(false)
      // A start key can recur (page → allow → page), so a start that
      // succeeds drops a refusal an earlier start with that key left.
      setRefusal(null)
      if (replacement.current) replacement.current = { createdAt: performance.now() }
      onCreated?.(state)
    },
    [onCreated],
  )

  // Stable, so the bridge's listener effect is not torn down and rebuilt on
  // every parent render — a renderer loss arriving in that gap is a canvas
  // that never says it died.
  const onRendererLostRef = useLatest(onRendererLost)
  const handleRendererLost = useCallback(() => {
    setRendererLost(true)
    drawReport.reset()
    runCallback(onRendererLostRef.current)
    const previous = replacement.current
    if (previous && performance.now() - previous.createdAt < REPEATED_LOSS_MS) {
      onRefused('renderer-unavailable')
      return
    }
    replacement.current = { createdAt: Number.POSITIVE_INFINITY }
    setRendererMount((mount) => mount + 1)
  }, [onRendererLostRef, drawReport, onRefused])

  const showFallback = fallback !== undefined && (rendererLost || !created)

  // The wrapper is CLEAR and the canvas inside re-enables itself.
  //
  // R3F writes `pointer-events: auto` onto its own div, and a Canvas laid
  // over a page — the normal shape for an overlay scene — is then a
  // full-viewport element that swallows every click, selection and scroll
  // the page was supposed to get. The caller cannot fix it: the reserved
  // fields say this belongs to the host, and the host's answer is a clear
  // parent with the gate driving the canvas itself, which is the one
  // arrangement where "solid only over a Surface" is true of the whole
  // element stack rather than just the innermost one.
  const wrapperStyle = useMemo(
    () => ({ ...style, pointerEvents: pointerMode === 'surfaces' ? ('none' as const) : ('auto' as const) }),
    [style, pointerMode],
  )

  return (
    <>
      <SurfaceOutwardSources host={host} />
      <SurfaceHostScope host={host}>
        <RendererStartBoundary key={startKey} onRefused={onRefused}>
          <Canvas
            {...canvasProps}
            camera={surfaceCanvasCamera(camera, orthographic)}
            orthographic={orthographic}
            gl={renderer}
            shadows={fiberShadows}
            flat
            frameloop={frameloop}
            dpr={drawingDpr}
            resize={resize}
            onCreated={handleCreated}
            style={wrapperStyle}
          >
            <SurfaceRendererFrames />
            <SurfaceHostBridge
              host={host}
              frameloop={frameloop}
              onRendererLost={handleRendererLost}
              onDisplayScale={setDisplayScale}
              displaySized={resize?.offsetSize!==true}
              drawReport={drawReport}
            />
            <FinishRigProvider lighting={lighting}>
              {children}
              <SurfaceInwardPresenters host={host} />
            </FinishRigProvider>
            {pointerMode === 'surfaces' ? <SurfacePointerBridge host={host} /> : null}
          </Canvas>
        </RendererStartBoundary>
      </SurfaceHostScope>
      {showFallback ? fallback : null}
    </>
  )
}
