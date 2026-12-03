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
import type { GpuDrawItem, GpuRenderer } from './webgpu'
import type { ScrollWindowBox } from './scrollWindow'
import { DEFAULT_OVERSCAN_PX } from './overscan'
import { GpuHostContext, getOrCreateGpuHost, hostInternals, type GpuRendererFallback } from './host'

// Same 10s guard window as Three SurfaceCanvas (decisions.md #73).
const REPEATED_LOSS_MS = 10_000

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
  const host = useMemo(() => getOrCreateGpuHost(id), [id])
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

  useEffect(() => {
    if (lighting === 'studio' || lighting === 'none' || !lighting.key || !isSurfaceLight(lighting.key)) {
      host.invalidate()
      return
    }
    const detach = attachSurfaceLight(lighting.key, () => host.invalidate())
    host.invalidate()
    return detach
  }, [host, lighting])

  useIsoLayoutEffect(() => {
    const internal = hostInternals.get(host)
    internal?.setRendererStatus(degraded ? failure : host.renderer ? 'ready' : 'preparing')
    return () => internal?.setRendererStatus('canvas-missing')
  }, [host, degraded, failure])

  useIsoLayoutEffect(() => {
    hostInternals.get(host)?.setOverscan(overscanRef.current)
    if (!canvasEl || degraded) return
    const degrade = (code: GpuRendererFallback, reason: string) => {
      if (process.env.NODE_ENV !== 'production') console.warn(`[munari/gpu] ${reason}`)
      setFailure(code)
    }
    const gpu = globalThis.navigator?.gpu
    if (!gpu) return degrade('adapter-unavailable', 'WebGPU unavailable; staying on retained page HTML.')

    let disposed = false
    let rafId = 0
    let scheduled = false
    let prevTime = performance.now()
    const frameTail = new Float32Array(24)
    let loadedEngine: GpuEngine | null = null
    let renderer: GpuRenderer | null = null
    let gate: { readonly dispose: () => void; readonly syncHover: () => void } | null = null
    const scrollWinBox: ScrollWindowBox = { current: null }

    const syncViewport = (applyStyle = true): boolean => {
      if (!loadedEngine) return false
      return loadedEngine.syncScrollViewport({
        hostEl: wrapperRef.current ?? canvasEl,
        canvasEl,
        viewport: host.viewport,
        renderer,
        overscan: overscanRef.current,
        fov: fovRef.current,
        stateBox: scrollWinBox,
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
          : Math.max(0, Math.min(now - prevTime, 1000 / 30))
      if (explicitDtMs === undefined) prevTime = now
      const elapsedMs = host.elapsedMs + dtMs
      host.elapsedMs = elapsedMs
      syncViewport(true)

      const internal = hostInternals.get(host)
      const items: GpuDrawItem[] = []
      internal?.beginRenderFrame()
      try {
        if (internal) {
          const surfaces = [...internal.surfaces.values()]
          const rects = surfaces.map((s) => s.pageEl()?.getBoundingClientRect() ?? null)
          for (let i = 0; i < surfaces.length; i++) {
            const item = surfaces[i]!.tick(dtMs, elapsedMs, host.viewport, rects[i])
            if (!item) continue
            if ('length' in item) items.push(...item)
            else items.push(item)
          }
        }
        renderer.render(items, loadedEngine.resolveFrameContext(host.viewport, host.lighting, elapsedMs, dtMs, frameTail))
        host.renderCount += 1
        gate?.syncHover()
      } finally {
        internal?.endRenderFrame()
      }

      if (explicitDtMs === undefined && frameloopRef.current !== 'manual' && (frameloopRef.current === 'always' || host.workClaims() > 0)) {
        schedule()
      }
      return true
    }

    const schedule = () => {
      if (disposed || scheduled || !renderer || frameloopRef.current === 'manual') return
      scheduled = true
      rafId = requestAnimationFrame(() => renderFrame())
    }

    const internal = hostInternals.get(host)
    const releaseScheduler = internal?.setScheduler(schedule)
    internal?.setManualStepper((dtMs) => (frameloopRef.current === 'manual' ? renderFrame(dtMs) : false))
    cancelPendingRef.current = () => {
      cancelAnimationFrame(rafId)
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
      const reanchor = syncViewport(false)
      if (reanchor || (!scrollWinBox.current?.active && Boolean(internal?.surfaces.size))) schedule()
    }
    window.addEventListener('resize', onResize, { passive: true })
    window.addEventListener('scroll', onScroll, { passive: true, capture: true })

    const handleLoss = (reason: string) => {
      if (disposed) return
      disposed = true
      cancelAnimationFrame(rafId)
      internal?.setManualStepper(null)
      gate?.dispose()
      gate = null
      loadedEngine = null
      internal?.setEngine(null)
      host.renderer = null
      host.canvas = null
      renderer = null
      const now = performance.now()
      const repeated = lastLossMsRef.current !== null && now - lastLossMsRef.current < REPEATED_LOSS_MS
      internal?.setRendererStatus(repeated ? 'renderer-unavailable' : 'preparing')
      if (internal) {
        for (const surface of internal.surfaces.values()) surface.onRendererLost()
      }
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
      disposed = true
      cancelPendingRef.current = null
      cancelAnimationFrame(rafId)
      releaseScheduler?.()
      internal?.setManualStepper(null)
      internal?.setEngine(null)
      loadedEngine = null
      ro.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
      gate?.dispose()
      gate = null
      host.renderer = null
      host.canvas = null
      renderer?.dispose()
    }
  }, [canvasEl, degraded, host, mountEpoch, pointerMode, softwareRendering])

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
