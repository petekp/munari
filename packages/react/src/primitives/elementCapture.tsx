// Element capture keeps native content in place while a kept copy of it
// supplies pixels (elementCopy.ts). Callback refs report attachment and
// removal; a frame's size is the element's footprint, its box rounded out to
// whole device pixels (elementFootprint.ts), and the store around it keeps the
// copy on the page's device-pixel phase.
import { use, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { context as threeRootContext } from '@react-three/fiber'
import { captureAvailable } from '@munari/core'
import {
  CaptureSource, connectCapture, setCaptureCopyBehind, setCaptureUnavailable, useCaptureHandle,
  type CaptureConnection, type CaptureHandle,
} from './capture'
import { applyCopyScrolls } from './domSnapshot'
import { installCopy } from './installCopy'
import { followElementCopy } from './elementCopyFollow'
import { copyFootprint, footprintRect, type CopyFootprint } from './elementFootprint'
import type { SurfaceResolution, SurfaceSize } from './surface/surfaceSourceRuntime'
import { useLatest } from './useLatest'

export interface ElementCaptureOptions {
  resolution?: SurfaceResolution
  /** Subtrees deliberately omitted from the captured image. */
  exclude?: string
  /**
   * Follow what the element does on its own — see `SurfaceHTMLProps.live`.
   * Off (the default), the copy is rebuilt when the user acts on the element
   * and its DOM answers, when its layout, stylesheets, fonts or images
   * change, when a transition or animation ends, and on `refresh()`. On,
   * every mutation and every running animation is followed, frame by frame.
   * Unlike a Surface's `live`, this one also holds on snapDOM, which
   * re-captures at most about four times a second.
   */
  live?: boolean
  onError?: (error: Error) => void
}

export interface ElementCapture extends CaptureHandle {
  /** Attach to the native element. Passing null releases its captured source. */
  ref(element: HTMLElement | null): void
  /**
   * Rebuild the copy now. Unless `live`, a change nobody made on the
   * element — new props, data arriving, a control elsewhere on the page —
   * looks like an animation and is not followed; call this from whatever
   * makes that change. Usable directly as an event handler.
   */
  refresh(): void
  /**
   * The viewport rect the frame shows: the attached element's current client
   * rect, carried out to the frame's footprint once a copy has landed. Null
   * when no element is attached.
   */
  getBounds(): DOMRect | null
}

export function useElementCapture(options: ElementCaptureOptions = {}): ElementCapture {
  const capture = useCaptureHandle()
  const [element, setElement] = useState<HTMLElement | null>(null)
  const attached = useRef<HTMLElement | null>(null)
  const refresh = useRef<() => void>(() => {})
  const errorRef = useLatest(options.onError)
  const { resolution = 'auto', exclude, live = false } = options
  const resolutionRef = useLatest(resolution)
  const liveRef = useLatest(live)
  const resolutionKey = Array.isArray(resolution) ? resolution.join(':') : resolution
  const activeConnection = useRef<CaptureConnection | null>(null)
  const footprint = useRef<CopyFootprint | null>(null)
  const ref = useCallback((next: HTMLElement | null) => {
    attached.current = next
    setElement(next)
  }, [])
  const result = useMemo(() => Object.assign(capture, {
    ref, refresh: () => refresh.current(), getBounds: () => {
      const rect = attached.current?.getBoundingClientRect() ?? null
      return rect && footprint.current ? footprintRect(rect, footprint.current) : rect
    },
  }), [capture, ref])

  useLayoutEffect(() => {
    if (!element) { setCaptureUnavailable(capture, 'waiting'); return }
    if (!captureAvailable()) {
      setCaptureUnavailable(capture, 'unsupported')
      return () => setCaptureUnavailable(capture, 'waiting')
    }
    if (element.ownerDocument !== document) {
      setCaptureUnavailable(capture, 'unsupported', 'Element capture uses elements in the current document.')
      return () => setCaptureUnavailable(capture, 'waiting')
    }
    let connection: CaptureConnection | null = null
    let lastReportedError = ''
    const wrapper = document.createElement('div')
    wrapper.style.cssText = 'display:block;position:relative;margin:0;padding:0;border:0;overflow:hidden;'
    const follow = followElementCopy(element, {
      exclude,
      following: () => liveRef.current ? 'live' : 'input',
      onCopy(copied) {
        const installed = installCopy(wrapper, copied.root, copied)
        wrapper.style.width = `${copied.size[0]}px`
        wrapper.style.height = `${copied.size[1]}px`
        const box = copyFootprint(copied, window.devicePixelRatio || 1)
        if (!connection) connection = connectCapture(capture, wrapper, copied.size, { box, resolution: resolutionRef.current, onError: error => errorRef.current?.(error) })
        else connection.setSize(copied.size, box)
        footprint.current = box
        applyCopyScrolls(installed.scrolls)
        activeConnection.current = connection
        connection.repaintCopy()
        lastReportedError = ''
      },
      onFailure(error, copying) {
        connection?.dispose()
        connection = null
        footprint.current = null
        activeConnection.current = null
        if (copying && error instanceof copying.ElementCopyUnmeasured) setCaptureUnavailable(capture, 'waiting', error.message)
        else if (copying && error instanceof copying.ElementCopyRefused) setCaptureUnavailable(capture, 'unsupported', error.message, error.code)
        else {
          setCaptureUnavailable(capture, 'error', error.message)
          if (error.message !== lastReportedError) errorRef.current?.(error)
        }
        lastReportedError = error.message
      },
      onBehind: behind => setCaptureCopyBehind(capture, behind),
    })
    refresh.current = follow.refresh
    return () => {
      follow.stop()
      refresh.current = () => {}
      connection?.dispose()
      activeConnection.current = null
      footprint.current = null
      if (!connection) setCaptureUnavailable(capture, 'waiting')
      setCaptureCopyBehind(capture, false)
    }
  }, [capture, element, exclude, errorRef, resolutionRef, liveRef])
  useLayoutEffect(() => activeConnection.current?.setResolution(resolutionRef.current), [resolutionKey, resolutionRef])
  // Switching live on rebuilds the state the copy stopped following at, so
  // the picture is current from the moment the flag is.
  const wasLive = useRef(live)
  useLayoutEffect(() => {
    if (live && !wasLive.current) refresh.current()
    wasLive.current = live
  }, [live])
  return result
}

export type CaptureContentProps = {
  capture: CaptureHandle; size: SurfaceSize; resolution?: SurfaceResolution
  /** See `ElementCaptureOptions.live`. */
  live?: boolean
  onError?: (error: Error) => void
} & ({ children: ReactNode; element?: never } | { element: HTMLElement | null; children?: never })

/** Authored capture content can be React markup or an already-built detached element. */
export function CaptureContent({ children, element, capture, size, resolution = 'auto', live = false, onError }: CaptureContentProps) {
  // Inside a Canvas the children portal below would be reconciled by react-three-fiber,
  // which fails on the first `<div>` with "Div is not part of the THREE namespace".
  // The `element` form portals nothing, so it works there.
  if (element === undefined && use(threeRootContext)) {
    throw new Error(
      'munari: <CaptureContent> children are HTML, so it must be placed in the page tree, not inside a ' +
        '<SurfaceCanvas> or <Canvas>. Create the handle with useCaptureHandle() in a page component, ' +
        'render <CaptureContent capture={handle}> there, and pass the same handle to the scene ' +
        'component that calls useCaptureFrame(handle). Inside a Canvas, pass a built element with ' +
        '`element` instead of children.',
    )
  }
  const [ownedRoot, setOwnedRoot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => { if (element === undefined) setOwnedRoot(document.createElement('div')) }, [element])
  const root = element === undefined ? ownedRoot : element
  const [width, height] = size
  useLayoutEffect(() => {
    if (!root || element !== undefined) return
    root.style.cssText = `position:relative;box-sizing:border-box;visibility:visible;width:${width}px;height:${height}px;`
  }, [root, width, height, element])
  if (!root) return null
  return <>
    {element === undefined && createPortal(children, root)}
    <CaptureSource capture={capture} adopt={root} size={size} resolution={resolution} live={live} onError={onError} />
  </>
}
