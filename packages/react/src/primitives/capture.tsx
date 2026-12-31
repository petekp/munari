// Capture sources — one owner publishes frames borrowed by any number of renderers.
// Source disposal clears the frame before any consumer can reuse its texture.
import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useThree } from '@react-three/fiber'
import { captureAvailable, warnOutlineOutside, type DomPaintReceipt } from '@munari/core'
import type { Texture } from 'three'
import type { SurfaceRefusalCode } from './surface/surfaceStatus'
import { createCopyDrawWait, type CopyDrawWait } from './copyDrawWait'
import type { SurfaceContentBox } from './surface/surfaceContentBoxes'
import { createSurfaceSourceRuntime, type SurfaceSize, type SurfaceResolution, type SurfaceSourceRuntime } from './surface/surfaceSourceRuntime'
import { validateSurfaceSize } from './surface/surfaceSize'
import { subscribeSurfaceDevicePixelRatio, readSurfaceDevicePixelRatio } from './surface/surfaceDevicePixelRatio'
import { useLatest } from './useLatest'

export interface CaptureFrame {
  readonly sourceId:number; readonly generation:number; readonly revision:number
  readonly texture:Texture
  /** The content's CSS size. UV 0..1 covers this box, even when the texture is larger. */
  readonly width:number; readonly height:number
  /**
   * Each `data-munari-anchor` box in CSS px from the frame's top left, by name,
   * measured with this frame's pixels. `null` means the boxes could not be
   * measured. An empty map means there are no anchors.
   */
  readonly anchors:Readonly<Record<string,Readonly<{x:number;y:number;width:number;height:number}>>>|null
}
export type CaptureStatus = {
  readonly status:'waiting'|'ready'|'unsupported'|'error'; readonly error?:string; readonly reason?:string
  /** Why the capture is 'unsupported', as the code a Surface reports (decisions.md #117). */
  readonly code?:SurfaceRefusalCode
  /**
   * True while the frame shows an older copy of the element, because the
   * element changed before a newer copy finished. Only `useElementCapture`
   * reports it.
   */
  readonly copyBehind:boolean
}
interface CaptureModel {
  frame:CaptureFrame|null; status:CaptureStatus
  /** Whether the copy it shows is older than the element; reported only while 'ready'. */
  copyWait:CopyDrawWait
  frameListeners:Set<()=>void>; statusListeners:Set<()=>void>; owner:object|null; consumers:number
}
const captures = new WeakMap<CaptureHandle,CaptureModel>()
export interface CaptureHandle { readonly kind:'capture' }
export function createCapture():CaptureHandle {
  const handle:CaptureHandle = { kind:'capture' }
  captures.set(handle,{frame:null,status:{status:'waiting',copyBehind:false},copyWait:createCopyDrawWait(()=>true),frameListeners:new Set(),statusListeners:new Set(),owner:null,consumers:0})
  return handle
}
export function useCaptureHandle() { return useMemo(createCapture,[]) }
function modelOf(handle:CaptureHandle) { const value=captures.get(handle); if(!value)throw new Error('Unknown capture handle');return value }
/** Publishes `status`, reporting the model's copyBehind while 'ready'. */
function captureStatus(model:CaptureModel,status:Omit<CaptureStatus,'copyBehind'>) {
  const next:CaptureStatus={...status,copyBehind:status.status==='ready'&&model.copyWait.behind}
  if(next.status===model.status.status && next.error===model.status.error && next.reason===model.status.reason && next.code===model.status.code && next.copyBehind===model.status.copyBehind)return
  model.status=next;for(const listener of model.statusListeners)listener()
}
export function useCaptureStatus(handle:CaptureHandle) {
  const model=modelOf(handle)
  return useSyncExternalStore(useMemo(()=>(listener:()=>void)=>{model.statusListeners.add(listener);return()=>model.statusListeners.delete(listener)},[model]),()=>model.status,()=>model.status)
}
export function useCaptureFrame(handle:CaptureHandle) {
  const model=modelOf(handle)
  const invalidate=useThree(state=>state.invalidate)
  const canvas=useThree(state=>state.gl.domElement)
  useLayoutEffect(()=>{canvas.dataset.apiCaptureConsumer=''},[canvas])
  // Renders again when a frame can appear or go away. A copyBehind flip only repaints, so it reads the status name alone.
  useSyncExternalStore(useCallback((listener:()=>void)=>{model.statusListeners.add(listener);return()=>model.statusListeners.delete(listener)},[model]),()=>model.status.status,()=>model.status.status)
  useLayoutEffect(()=>subscribeCaptureFrames(handle,invalidate),[handle,invalidate])
  return useMemo(()=>({get:()=>model.frame}),[model])
}

export function subscribeCaptureFrames(handle:CaptureHandle,onFrame:()=>void):()=>void {
  const model=modelOf(handle)
  // Readers in one canvas share invalidate, but each owns its subscription.
  const wake=()=>onFrame()
  let subscribed=true
  model.consumers++;model.frameListeners.add(wake);wake()
  return()=>{if(!subscribed)return;subscribed=false;model.consumers--;model.frameListeners.delete(wake)}
}

export interface CaptureConnection {
  /** `box` is where the content's own box lies in the `size` box; omitted, the whole of it. */
  setSize(size: SurfaceSize, box?: SurfaceContentBox): void
  setResolution(resolution: SurfaceResolution): void
  setLive(live: boolean): void
  repaint(): void
  /** Repaints a copy that just landed: a copyBehind standing then holds until a frame shows a paint of it. */
  repaintCopy(): void
  dispose(): void
  /** The paint behind the latest frame, for a caller that must prove its upload. */
  currentPaint(): DomPaintReceipt | null
  /** True when the engine's draw can trail its paint receipt (decisions.md #60). */
  drawTrailsPaint(): boolean
}

export function setCaptureUnavailable(handle: CaptureHandle, status: 'waiting' | 'unsupported' | 'error', error?: string, code?: SurfaceRefusalCode) {
  const model = modelOf(handle)
  model.frame = null
  model.copyWait.clear()
  captureStatus(model, status === 'error' ? { status, error } : status === 'unsupported' ? { status, reason: error, code: code ?? 'capture-unavailable' } : { status, reason: error })
  for (const listener of model.frameListeners) listener()
}

/** Whether the copy on show is older than its element; reported only while 'ready', and after a newer copy lands until a frame shows it (`CaptureConnection.repaintCopy`). */
export function setCaptureCopyBehind(handle: CaptureHandle, behind: boolean) {
  const model = modelOf(handle)
  model.copyWait.follow(behind)
  if (model.status.status === 'ready') captureStatus(model, { status: 'ready' })
}

// Both attached-element capture and authored React content publish through this owner.
/** A paint's anchors in CSS px from the top left of the content box it shows. */
function frameAnchors(receipt: DomPaintReceipt, box: SurfaceContentBox | null): CaptureFrame['anchors'] {
  if (receipt.anchors.status !== 'measured') return null
  const [width, height] = receipt.paintedSize
  const anchors: Record<string, Readonly<{x:number;y:number;width:number;height:number}>> = {}
  for (const [name, rect] of Object.entries(receipt.anchors.boxes)) {
    anchors[name] = Object.freeze({
      x: rect.uMin * width - (box?.x ?? 0), y: (1 - rect.vMax) * height - (box?.y ?? 0),
      width: rect.cssWidth, height: rect.cssHeight,
    })
  }
  return Object.freeze(anchors)
}
export function connectCapture(handle: CaptureHandle, element: HTMLElement, size: SurfaceSize, options: {
  /** See `CaptureConnection.setSize`. */
  box?: SurfaceContentBox
  resolution?: SurfaceResolution
  /** See `ElementCaptureOptions.live`. */
  live?: boolean
  /** The page element `element` is a copy of: a drag on it is captured at the hand's pace (decisions.md #60). */
  copyOf?: HTMLElement
  onError?: (error: Error) => void
} = {}): CaptureConnection {
  validateSurfaceSize(size)
  const model = modelOf(handle)
  if (model.owner) throw new Error('A capture has one source owner')
  const owner = {}
  model.owner = owner
  let source: SurfaceSourceRuntime | null = null
  let frame = 0
  let alive = true
  let revision = 0
  let lastKey = ''
  let stopPaint = () => {}
  let stopDensity = () => {}
  let stopHearing = () => {}
  const previousInert = element.inert
  const previousHidden = element.getAttribute('aria-hidden')
  const notify = () => { for (const listener of model.frameListeners) listener() }
  const report = (error: Error) => {
    setCaptureUnavailable(handle, 'error', error.message)
    options.onError?.(error)
  }
  const publish = () => {
    const receipt = source?.currentPaint()
    const texture = source?.texture()
    if (!receipt || !texture || !source?.uploaded()) return
    const key = `${receipt.frame.sourceId}:${receipt.frame.generation}:${texture.version}`
    if (key === lastKey) return
    lastKey = key
    const box = source.contentBoxFor(receipt.read)
    model.copyWait.drawn(receipt.read)
    model.frame = Object.freeze({
      sourceId: receipt.frame.sourceId, generation: receipt.frame.generation,
      revision: ++revision, texture, width: box?.width ?? receipt.paintedSize[0],
      height: box?.height ?? receipt.paintedSize[1], anchors: frameAnchors(receipt, box),
    })
    captureStatus(model, { status: 'ready' })
    notify()
  }
  const tick = () => {
    frame = 0
    if (!alive || !source) return
    const working = source.frame()
    publish()
    if (working) frame = requestAnimationFrame(tick)
  }
  const wake = () => { if (alive && source && !frame) frame = requestAnimationFrame(tick) }
  const connection: CaptureConnection = {
    setSize(next, box) { validateSurfaceSize(next); source?.setSize(next); source?.setContentBox(box ?? null); wake() },
    setResolution(next) { source?.setResolution(next); wake() },
    setLive(next) { source?.setLive(next); wake() },
    repaint() { source?.source.repaint(); wake() },
    repaintCopy() {
      if (model.owner === owner && source) model.copyWait.land(source.nextRead())
      connection.repaint()
    },
    currentPaint: () => source?.currentPaint() ?? null,
    drawTrailsPaint: () => source?.source.drawTrailsPaint ?? false,
    dispose() {
      if (!alive) return
      alive = false
      cancelAnimationFrame(frame)
      stopPaint()
      stopDensity()
      stopHearing()
      if (source) {
        source.dispose()
        element.inert = previousInert
        if (previousHidden === null) element.removeAttribute('aria-hidden')
        else element.setAttribute('aria-hidden', previousHidden)
      }
      if (model.owner === owner) {
        model.owner = null
        setCaptureUnavailable(handle, 'waiting')
      }
    },
  }
  setCaptureUnavailable(handle, 'waiting')
  if (!captureAvailable()) {
    setCaptureUnavailable(handle, 'unsupported')
    return connection
  }
  try {
    source = createSurfaceSourceRuntime({
      content: element, size, resolution: options.resolution ?? 'auto', live: options.live ?? false,
      pixelRatio: window.devicePixelRatio, onError: report,
    })
  } catch (cause) {
    report(cause instanceof Error ? cause : new Error(String(cause)))
    return connection
  }
  if (process.env.NODE_ENV !== 'production') warnOutlineOutside(element)
  source.source.canvas.dataset.apiCapture = ''
  element.inert = true
  element.setAttribute('aria-hidden', 'true')
  source.setContentBox(options.box ?? null)
  if (options.copyOf) stopHearing = source.source.hearInput(options.copyOf)
  stopPaint = source.subscribePaint(wake)
  stopDensity=subscribeSurfaceDevicePixelRatio(()=>{source?.setPixelRatio(readSurfaceDevicePixelRatio());wake()})
  wake()
  return connection
}

export function CaptureSource({ capture, adopt, size, resolution = 'auto', live = false, onError }: {
  capture: CaptureHandle; adopt: HTMLElement | null; size: SurfaceSize
  resolution?: SurfaceResolution; live?: boolean; onError?: (error: Error) => void
}) {
  const connection = useRef<CaptureConnection | null>(null)
  const sizeRef = useLatest(size)
  const resolutionRef = useLatest(resolution)
  const liveRef = useLatest(live)
  const errorRef = useLatest(onError)
  const resolutionKey = Array.isArray(resolution) ? resolution.join(':') : resolution
  const [width, height] = size
  useLayoutEffect(() => {
    if (!adopt) return
    const current = connectCapture(capture, adopt, sizeRef.current, {
      resolution: resolutionRef.current, live: liveRef.current, onError: error => errorRef.current?.(error),
    })
    connection.current = current
    return () => { current.dispose(); if (connection.current === current) connection.current = null }
  }, [capture, adopt, sizeRef, errorRef, resolutionRef, liveRef])
  useLayoutEffect(() => connection.current?.setSize([width, height]), [width, height])
  useLayoutEffect(() => connection.current?.setResolution(resolutionRef.current), [resolutionKey, resolutionRef])
  useLayoutEffect(() => connection.current?.setLive(live), [live])
  return null
}

export function inspectCapture(handle:CaptureHandle) {const model=modelOf(handle);return {status:model.status,frame:model.frame,consumers:model.consumers}}
