// WebGPU SurfaceCanvas — owns the GpuRenderer lifecycle, lighting rig,
// pointer forwarding, device-loss recovery, and clean no-WebGPU fallback.
//
// The law: a single React tree draws DOM content cleanly onto the page until a
// WebGPU pipeline and texture are proven ready; on `device.lost`, every Surface
// returns synchronously to its page presentation and the host attempts at most
// one automatic remount unless losses recur within `REPEATED_LOSS_MS`
// (decisions.md #73). An engine download that fails keeps the page and is tried
// again until it arrives, so one dropped connection does not end the canvas.
// Moving a `createSurfaceLight()` handle invalidates only
// frames, without React re-renders (`decisions.md #79`).
//
// Ownership: this component owns the WebGPU `<canvas>` and `GpuHost`; `Surface`
// owns its retained DOM source and GPU presenter.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { drawsBeforePaintWithinLimit, drawsWithinLimit, keepLoading, lazyModule } from '@munari/core'
import { useIsoLayoutEffect } from './surfaceDom'
import { DEFAULT_CANVAS_FOV } from '../primitives/surface/canvasViewport'
import { runCallback } from '../primitives/surface/runCallback'
import { useLatest } from '../primitives/useLatest'
import {
  attachSurfaceLight,
  isSurfaceLight,
  type SurfaceLighting,
} from '../primitives/surface/surfaceLight'
import {
  SOFTWARE_RENDERING_SKIPPED_REASON,
  isFallbackGpuAdapter,
  type SurfaceSoftwareRendering,
} from '../primitives/surface/surfaceSupport'
import type { GpuEngine } from './gpuEngine'
import type { GpuRenderer } from './webgpu'
import type { CanvasScrollState } from './scrollWindow'
import { DEFAULT_OVERSCAN_PX } from './overscan'
import { GpuHostContext, canvasRests, createGpuHost, hostInternals, mountGpuHost, type GpuHost, type GpuRendererFallback, type GpuRendererStatus } from './host'

// Same 10s guard window as Three SurfaceCanvas (decisions.md #73).
const REPEATED_LOSS_MS = 10_000

const engineCode = lazyModule(() => import('./gpuEngine'), 'the WebGPU code could not load, so Surfaces stay on the page.')

/** Why this canvas draws nothing. `'engine-missing'` reports `'renderer-unavailable'` and ends once the engine code arrives. */
type CanvasFailure = GpuRendererFallback | 'engine-missing'

export interface SurfaceCanvasProps {
  readonly id?: string
  readonly frameloop?: 'demand' | 'always' | 'manual'
  readonly pointerMode?: 'scene' | 'surfaces'
  readonly fov?: number
  /**
   * In long content, how many CSS px past the viewport the canvas draws on each
   * side. Default 320. A Surface far outside it can give up its GPU resources.
   * `-1` makes the canvas cover all of its content and keeps every Surface.
   */
  readonly overscan?: number
  readonly lighting?: SurfaceLighting
  /**
   * What this canvas does when the browser offers only a software GPU adapter,
   * such as SwiftShader.
   * - `'page'` (default): keep every Surface on the page, and load no GPU code.
   * - `'allow'`: draw with it, for CI and tests.
   */
  readonly softwareRendering?: SurfaceSoftwareRendering
  readonly style?: CSSProperties
  readonly children?: ReactNode
  readonly onReady?: (renderer: GpuRenderer) => void
  readonly onRendererLost?: (reason: string) => void
}

export function SurfaceCanvas({
  id = '',
  frameloop = 'demand',
  pointerMode = 'surfaces',
  fov = DEFAULT_CANVAS_FOV,
  overscan = DEFAULT_OVERSCAN_PX,
  lighting = 'studio',
  softwareRendering = 'page',
  style,
  children,
  onReady,
  onRendererLost,
}: SurfaceCanvasProps) {
  const candidate = useMemo(() => createGpuHost(id), [id])
  const [mounted, setMounted] = useState<{ readonly candidate: GpuHost; readonly host: GpuHost } | null>(null)
  // Until the mount below runs, this canvas has not yet adopted the pending
  // host a Surface beside it may have registered with, so nothing starts a
  // renderer on the candidate.
  const hostMounted = mounted?.candidate === candidate
  const host = hostMounted ? mounted.host : candidate
  useIsoLayoutEffect(() => {
    host.lighting = lighting
  }, [host, lighting])
  const wrapperRef = useRef<HTMLDivElement>(null)
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null)
  const [mountEpoch, setMountEpoch] = useState(0)
  const [failure, setFailure] = useState<CanvasFailure | null>(null)
  const degraded = failure !== null && (failure !== 'software-rendering' || softwareRendering === 'page')
  const lastLossMsRef = useRef<number | null>(null)
  const cancelPendingRef = useRef<(() => void) | null>(null)
  const frameloopRef = useLatest(frameloop)
  const fovRef = useLatest(fov)
  const overscanRef = useLatest(overscan)
  const onReadyRef = useLatest(onReady)
  const onLostRef = useLatest(onRendererLost)

  useIsoLayoutEffect(() => {
    const mount = mountGpuHost(candidate)
    setMounted({ candidate, host: mount.host })
    return () => mount.release()
  }, [candidate])

  useEffect(() => {
    host.invalidate()
    if (lighting === 'studio' || lighting === 'none') return
    const { key, panel } = lighting
    const handles = [key && isSurfaceLight(key) ? key : null, panel?.at ?? null]
    const internal = hostInternals.get(host)
    const detachers = handles.map((handle) => handle && attachSurfaceLight(handle, () => internal?.engine?.invalidateForKeyLight(host)))
    return () => detachers.forEach((detach) => detach?.())
  }, [host, lighting])

  useIsoLayoutEffect(() => {
    if (!hostMounted) return
    const internal = hostInternals.get(host)
    const refusal = failure === 'engine-missing' ? 'renderer-unavailable' : failure
    internal?.setRendererStatus(degraded && refusal ? refusal : host.renderer ? 'ready' : 'preparing')
    return () => internal?.setRendererStatus('canvas-missing')
  }, [host, hostMounted, degraded, failure])

  useEffect(() => {
    if (failure === 'engine-missing') return keepLoading(engineCode, () => setFailure(null))
  }, [failure])

  useIsoLayoutEffect(() => {
    hostInternals.get(host)?.setOverscan(overscanRef.current)
    if (!canvasEl || degraded || !hostMounted) return
    const degrade = (code: GpuRendererFallback, reason: string) => {
      if (process.env.NODE_ENV !== 'production') console.warn(`[munari/gpu] ${reason}`)
      setFailure(code)
    }
    const gpu = globalThis.navigator?.gpu
    if (!gpu) return degrade('adapter-unavailable', 'WebGPU unavailable; staying on retained page HTML.')

    let disposed = false
    let rafId = 0
    let cancelGpuWait: (() => void) | null = null
    let scheduled = false
    let prevTime = performance.now()
    let resumesFromIdle = true
    let frameTail: ReturnType<GpuEngine['createFrameTail']> | null = null
    let frameStep: ReturnType<GpuEngine['createFrameStepClock']> | null = null
    let loadedEngine: GpuEngine | null = null
    let renderer: GpuRenderer | null = null
    let gate: { readonly dispose: () => void; readonly syncHover: () => void } | null = null
    const internal = hostInternals.get(host)
    const scroll: CanvasScrollState = { appliedWindow: null, missed: false, shows: { place: false, camera: false, partial: false } }

    const syncViewport = (applyStyle = true, scrolled?: EventTarget | null, contentMoved = false): boolean => {
      if (!loadedEngine) return false
      return loadedEngine.syncScrollViewport({
        hostEl: wrapperRef.current ?? canvasEl,
        canvasEl,
        host,
        renderer,
        overscan: overscanRef.current,
        fov: fovRef.current,
        scroll,
        applyStyle,
        scrolled,
        contentMoved,
      })
    }

    const syncHover = () => gate?.syncHover()

    const renderFrame = (explicitDtMs?: number): boolean => {
      if (explicitDtMs === undefined) scheduled = false
      if (disposed || !renderer || !loadedEngine || !frameTail) return false
      const now = performance.now()
      const dtMs =
        explicitDtMs !== undefined
          ? Number.isFinite(explicitDtMs)
            ? Math.max(0, explicitDtMs)
            : 0
          : (frameStep ??= loadedEngine.createFrameStepClock()).step(now - prevTime, resumesFromIdle)
      if (explicitDtMs === undefined) prevTime = now
      host.elapsedMs += dtMs
      const canvasMoved = syncViewport(true)
      internal?.beginRenderFrame(now)
      const canFollow = explicitDtMs === undefined && frameloopRef.current !== 'manual'
      try {
        scroll.shows = loadedEngine.drawSurfaceFrame(host, renderer, dtMs, now, frameTail, canvasMoved, syncHover, explicitDtMs !== undefined, canFollow ? scroll.band : null)
        host.renderCount += 1
        syncHover()
      } finally {
        internal?.endRenderFrame()
        if (!disposed && canFollow && (frameloopRef.current === 'always' || host.workClaims() > 0 || scroll.shows.partial)) {
          schedule()
        }
        // A frame asked for before this one ended continues the loop; any later
        // one resumes it after an idle gap (decisions.md #114).
        resumesFromIdle = !scheduled
      }
      return true
    }

    // The limit is checked when the frame draws, because a frame asked for
    // while another draws sees the count from before that one's submission.
    const drawWithinLimit = () => {
      if (renderer && !drawsWithinLimit(renderer.framesInFlight())) {
        cancelGpuWait = renderer.onFrameComplete(() => {
          cancelGpuWait = null
          requestFrame()
        })
        return
      }
      renderFrame()
    }
    const requestFrame = () => {
      rafId = requestAnimationFrame(drawWithinLimit)
    }

    const cancelFrame = () => {
      cancelAnimationFrame(rafId)
      cancelGpuWait?.()
      cancelGpuWait = null
    }

    const schedule = () => {
      if (disposed || scheduled || !renderer || frameloopRef.current === 'manual') return
      scheduled = true
      requestFrame()
    }

    // A microtask runs before the paint that shows the page change that asked
    // for it, even one made after this frame's draw.
    let drawQueued = false
    const drawBeforePaint = () => {
      if (drawQueued || disposed) return
      if (!renderer || frameloopRef.current === 'manual') return schedule()
      drawQueued = true
      queueMicrotask(() => {
        drawQueued = false
        if (disposed || !renderer || frameloopRef.current === 'manual') return
        if (!drawsBeforePaintWithinLimit(renderer.framesInFlight())) {
          schedule()
          return
        }
        cancelFrame()
        renderFrame()
      })
    }
    const releaseScheduler = internal?.setScheduler(schedule, () => scheduled, drawBeforePaint)
    internal?.setManualStepper((dtMs) => (frameloopRef.current === 'manual' ? renderFrame(dtMs) : false))
    cancelPendingRef.current = () => {
      // The pending frame draws what the last one left out.
      if (scroll.shows.partial) return
      cancelFrame()
      scheduled = false
    }

    const hostEl = wrapperRef.current ?? canvasEl
    const onResize = () => {
      syncViewport(false)
      schedule()
    }
    const ro = new ResizeObserver(onResize)
    ro.observe(hostEl)
    const onScroll = (event: Event) => {
      if (syncViewport(false, event.target)) schedule()
    }
    // The native route's host is fixed to the viewport, and the drawn content
    // moves with the canvas, so a canvas that moved with no draw re-places it.
    const followPlacement = (contentMoved: boolean) => {
      if (syncViewport(false, null, contentMoved)) schedule()
      else syncHover()
    }
    window.addEventListener('resize', onResize, { passive: true })
    window.addEventListener('scroll', onScroll, { passive: true, capture: true })

    // Losing the renderer and ending it on purpose are one event: each Surface
    // returns to the page before the renderer goes. React runs this effect's
    // cleanup before it removes the canvas, so a Surface declared beside an
    // unmounted canvas is back on the page in the frame the canvas leaves.
    const endRenderer = (status?: GpuRendererStatus) => {
      const ended = renderer
      disposed = true
      cancelFrame()
      scheduled = false
      internal?.setManualStepper(null)
      gate?.dispose()
      gate = null
      loadedEngine = null
      internal?.setEngine(null)
      host.renderer = null
      host.canvas = null
      renderer = null
      if (status) internal?.setRendererStatus(status)
      if (ended && internal) {
        for (const surface of internal.surfaces.values()) surface.onRendererLost()
        // No submission will open a released reveal section now (decisions.md #108).
        for (const section of [...internal.reveals]) section.open()
      }
      return ended
    }

    const handleLoss = (reason: string) => {
      if (disposed) return
      const now = performance.now()
      const repeated = lastLossMsRef.current !== null && now - lastLossMsRef.current < REPEATED_LOSS_MS
      endRenderer(repeated ? 'renderer-unavailable' : 'preparing')?.dispose()
      runCallback(() => onLostRef.current?.(reason))
      lastLossMsRef.current = now
      if (repeated) setFailure('renderer-unavailable')
      else setMountEpoch((e) => e + 1)
    }

    void gpu
      .requestAdapter()
      .catch(() => null)
      .then(async (adapter) => {
        if (disposed) return
        if (!adapter || (softwareRendering === 'page' && isFallbackGpuAdapter(adapter))) {
          return degrade(
            adapter ? 'software-rendering' : 'adapter-unavailable',
            adapter
              ? SOFTWARE_RENDERING_SKIPPED_REASON
              : 'WebGPU unavailable; staying on retained page HTML.',
          )
        }
        const engine = await engineCode.settled()
        if (disposed) return
        if (!engine) {
          setFailure('engine-missing')
          return
        }
        engine.registerPointerLifecycleBridge({
          onEnterCapture: engine.enterCaptureHover,
          onLeaveCapture: engine.leaveCaptureToPage,
          onClearCapture: engine.clearCaptureHover,
        })
        const lit = engine.lightingReady(host.lighting)
        const r = await engine.createGpuRenderer(canvasEl, handleLoss, adapter, () => host.invalidate(), () => canvasRests(host))
        await lit
        if (disposed) {
          r.dispose()
          return
        }
        loadedEngine = engine
        frameTail = engine.createFrameTail()
        renderer = r
        internal?.setEngine(engine)
        host.renderer = r
        host.canvas = canvasEl
        syncViewport()
        gate = engine.installPointerGate(host, canvasEl, pointerMode)
        engine.followPlacement(canvasEl, followPlacement)
        internal?.setRendererStatus('ready')
        setFailure(null)
        return r
      })
      .catch((err) => {
        if (disposed) return
        if (process.env.NODE_ENV !== 'production') {
          console.warn('[munari/gpu] WebGPU unavailable; staying on retained page HTML.', err)
        }
        setFailure('renderer-unavailable')
      })
      .then(r => {
        if (!r || disposed) return
        const notify = (callback: () => void) => {
          try { callback() } catch (error) { queueMicrotask(() => { throw error }) }
        }
        notify(() => onReadyRef.current?.(r))
        if (internal) for (const listener of internal.readyListeners) notify(listener)
        schedule()
      })

    return () => {
      cancelPendingRef.current = null
      releaseScheduler?.()
      ro.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
      endRenderer()?.dispose()
    }
  }, [canvasEl, degraded, host, hostMounted, mountEpoch, pointerMode, softwareRendering])

  useEffect(() => {
    hostInternals.get(host)?.setOverscan(overscan)
    if (frameloop === 'manual') {
      cancelPendingRef.current?.()
      return
    }
    host.invalidate()
  }, [host, frameloop, fov, overscan])

  useIsoLayoutEffect(() => {
    const wrapper = wrapperRef.current
    if (!wrapper || !canvasEl || pointerMode !== 'surfaces') return
    const syncPointerPassthrough = () => {
      const hasNativeContent = Array.from(wrapper.childNodes).some(child => (
        child !== canvasEl && (child.nodeType === Node.ELEMENT_NODE || child.nodeType === Node.TEXT_NODE)
      ))
      wrapper.toggleAttribute('data-munari-gpu-pass-through', !hasNativeContent)
    }
    syncPointerPassthrough()
    const observer = new MutationObserver(syncPointerPassthrough)
    observer.observe(wrapper, { childList: true })
    return () => {
      observer.disconnect()
      wrapper.removeAttribute('data-munari-gpu-pass-through')
    }
  }, [canvasEl, pointerMode])

  const wrapperStyle = useMemo<CSSProperties>(
    () => ({
      position: 'relative',
      ...style,
    }),
    [style],
  )
  return (
    <GpuHostContext value={host}>
      <div ref={wrapperRef} style={wrapperStyle}>
        {children}
        <canvas
          key={mountEpoch}
          ref={setCanvasEl}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            height: '100%',
            zIndex: 10,
            display: degraded ? 'none' : 'block',
            pointerEvents: pointerMode === 'surfaces' ? 'none' : 'auto',
          }}
        />
      </div>
    </GpuHostContext>
  )
}
