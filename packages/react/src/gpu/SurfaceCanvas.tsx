// WebGPU SurfaceCanvas — owns the GpuRenderer lifecycle, lighting rig,
// pointer forwarding, device-loss recovery, and clean no-WebGPU fallback.
//
// The law: a single React tree draws DOM content cleanly onto the page until a
// WebGPU pipeline and texture are proven ready; on `device.lost`, every Surface
// returns synchronously to its page presentation and the host attempts at most
// one automatic remount unless losses recur within `REPEATED_LOSS_MS`
// (decisions.md #73). Moving a `createSurfaceLight()` handle invalidates only
// frames, without React re-renders (`decisions.md #79`).
//
// Ownership: this component owns the WebGPU `<canvas>` and `GpuHost`; `Surface`
// owns its retained DOM source and GPU presenter.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useIsoLayoutEffect } from './surfaceDom'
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
import { GpuHostContext, createGpuHost, hostInternals, mountGpuHost, type GpuHost, type GpuRendererFallback, type GpuRendererStatus } from './host'

// Same 10s guard window as Three SurfaceCanvas (decisions.md #73).
const REPEATED_LOSS_MS = 10_000
// Frames of GPU work the loop lets queue before it waits for one to finish
// (decisions.md #116).
const MAX_FRAMES_IN_FLIGHT = 2
// A removal's draw may queue one frame past that, so the paint that drops a
// Surface from the page drops it from the scene too (decisions.md #126).
const MAX_FRAMES_IN_FLIGHT_FOR_REMOVAL = MAX_FRAMES_IN_FLIGHT + 1

export interface SurfaceCanvasProps {
  readonly id?: string
  readonly frameloop?: 'demand' | 'always' | 'manual'
  readonly pointerMode?: 'scene' | 'surfaces'
  readonly fov?: number
  readonly overscan?: number
  readonly lighting?: SurfaceLighting
  /**
   * What this canvas does when the GPU adapter is software/fallback (e.g. SwiftShader):
   * - `'page'` (default): keep every Surface on retained page HTML without loading the GPU engine.
   * - `'allow'`: run WebGPU anyway (for software CI runners and tests).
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
  fov = 42,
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
  host.lighting = lighting
  const wrapperRef = useRef<HTMLDivElement>(null)
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null)
  const [mountEpoch, setMountEpoch] = useState(0)
  const [failure, setFailure] = useState<GpuRendererFallback | null>(null)
  const degraded = failure !== null && (failure !== 'software-rendering' || softwareRendering === 'page')
  const lastLossMsRef = useRef<number | null>(null)
  const cancelPendingRef = useRef<(() => void) | null>(null)
  const frameloopRef = useRef(frameloop)
  frameloopRef.current = frameloop
  const fovRef = useRef(fov)
  fovRef.current = fov
  const overscanRef = useRef(overscan)
  overscanRef.current = overscan
  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady
  const onLostRef = useRef(onRendererLost)
  onLostRef.current = onRendererLost

  useIsoLayoutEffect(() => {
    const mount = mountGpuHost(candidate)
    setMounted({ candidate, host: mount.host })
    return () => mount.release()
  }, [candidate])

  useEffect(() => {
    host.invalidate()
    if (lighting === 'studio' || lighting === 'none' || !lighting.key || !isSurfaceLight(lighting.key)) return
    const internal = hostInternals.get(host)
    return attachSurfaceLight(lighting.key, () => internal?.engine?.invalidateForKeyLight(host))
  }, [host, lighting])

  useIsoLayoutEffect(() => {
    if (!hostMounted) return
    const internal = hostInternals.get(host)
    internal?.setRendererStatus(degraded ? failure : host.renderer ? 'ready' : 'preparing')
    return () => internal?.setRendererStatus('canvas-missing')
  }, [host, hostMounted, degraded, failure])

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
    const frameTail = new Float32Array(24)
    let loadedEngine: GpuEngine | null = null
    let renderer: GpuRenderer | null = null
    let gate: { readonly dispose: () => void; readonly syncHover: () => void } | null = null
    const internal = hostInternals.get(host)
    const scroll: CanvasScrollState = { appliedWindow: null, redrawOnMove: false }

    const syncViewport = (applyStyle = true): boolean => {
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
      })
    }

    const renderFrame = (explicitDtMs?: number): boolean => {
      if (explicitDtMs === undefined) scheduled = false
      if (disposed || !renderer || !loadedEngine) return false
      const now = performance.now()
      const dtMs =
        explicitDtMs !== undefined
          ? Number.isFinite(explicitDtMs)
            ? Math.max(0, explicitDtMs)
            : 0
          : loadedEngine.frameStepMs(now - prevTime, resumesFromIdle)
      if (explicitDtMs === undefined) prevTime = now
      host.elapsedMs += dtMs
      syncViewport(true)
      internal?.beginRenderFrame(now)
      try {
        scroll.redrawOnMove = loadedEngine.drawSurfaceFrame(host, renderer, dtMs, now, frameTail)
        host.renderCount += 1
        gate?.syncHover()
      } finally {
        internal?.endRenderFrame()
      }

      if (explicitDtMs === undefined && frameloopRef.current !== 'manual' && (frameloopRef.current === 'always' || host.workClaims() > 0)) {
        schedule()
      }
      // A frame asked for before this one ended continues the loop; any later
      // one resumes it after an idle gap (decisions.md #114).
      resumesFromIdle = !scheduled
      return true
    }

    // The limit is checked when the frame draws, because a frame asked for
    // while another draws sees the count from before that one's submission.
    const drawWithinLimit = () => {
      if (renderer && renderer.framesInFlight() >= MAX_FRAMES_IN_FLIGHT) {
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
        if (disposed || !renderer) return
        if (renderer.framesInFlight() >= MAX_FRAMES_IN_FLIGHT_FOR_REMOVAL) {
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
    const onScroll = () => {
      if (syncViewport(false)) schedule()
    }
    // The native route's host is fixed to the viewport, and the drawn content
    // moves with the canvas, so a canvas that moved with no draw re-places it.
    const followCanvas = () => {
      if (syncViewport(false)) schedule()
      else gate?.syncHover()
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
      endRenderer(repeated ? 'renderer-unavailable' : 'preparing')
      onLostRef.current?.(reason)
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
        const engine = await import('./gpuEngine')
        if (disposed) return
        engine.registerPointerLifecycleBridge({
          onEnterCapture: engine.enterCaptureHover,
          onLeaveCapture: engine.leaveCaptureToPage,
          onClearCapture: engine.clearCaptureHover,
        })
        const r = await engine.createGpuRenderer(canvasEl, handleLoss, adapter)
        if (disposed) {
          r.dispose()
          return
        }
        loadedEngine = engine
        renderer = r
        internal?.setEngine(engine)
        host.renderer = r
        host.canvas = canvasEl
        syncViewport()
        gate = engine.installPointerGate(host, canvasEl, pointerMode)
        engine.followCanvasMoves(canvasEl, followCanvas)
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
