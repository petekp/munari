// Element capture keeps native content in place while a kept copy of it
// supplies pixels (elementCopy.ts). Callback refs report attachment and
// removal; a frame's size is the element's box, and the store around it
// keeps the copy on the page's device-pixel phase.
import { use, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { context as threeRootContext } from '@react-three/fiber'
import { captureAvailable, createInputWindow, hasRunningMotion } from '@munari/core'
import {
  CaptureSource, connectCapture, setCaptureUnavailable, useCaptureHandle,
  type CaptureConnection, type CaptureHandle,
} from './capture'
import { applyCopyScrolls } from './domSnapshot'
import { FOREIGN_CAPTURE_SELECTOR } from './elementCopyContract'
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
  /** Current viewport position, independent of the last painted frame's dimensions. */
  getBounds(): DOMRect | null
}

const foreign = (target: EventTarget | Node | null) =>
  target instanceof Element ? target.closest(FOREIGN_CAPTURE_SELECTOR) !== null : false
// What changes the element's picture without mutating it: the user's own
// state on it (hover, focus, a value, a scroll) and the ends of motion.
const EVENTS = ['input', 'change', 'pointerover', 'pointerout', 'pointerdown', 'pointerup', 'focusin', 'focusout', 'scroll', 'load', 'transitionend', 'animationend', 'animationstart', 'transitionrun']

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
  const ref = useCallback((next: HTMLElement | null) => {
    attached.current = next
    setElement(next)
  }, [])
  const result = useMemo(() => Object.assign(capture, {
    ref, refresh: () => refresh.current(), getBounds: () => attached.current?.getBoundingClientRect() ?? null,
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
    let frame = 0
    let alive = true
    let lastReportedError = ''
    // One build at a time; a change during it starts the next after it.
    let building: AbortController | null = null
    let again = false
    const wrapper = document.createElement('div')
    wrapper.style.cssText = 'display:block;position:relative;margin:0;padding:0;border:0;overflow:hidden;'
    const fail = (cause: unknown, copying: typeof import('./elementCopy') | null) => {
      connection?.dispose()
      connection = null
      activeConnection.current = null
      const error = cause instanceof Error ? cause : new Error(String(cause))
      if (copying && error instanceof copying.ElementCopyUnmeasured) setCaptureUnavailable(capture, 'waiting', error.message)
      else if (copying && error instanceof copying.ElementCopyRefused) setCaptureUnavailable(capture, 'unsupported', error.message, error.code)
      else {
        setCaptureUnavailable(capture, 'error', error.message)
        if (error.message !== lastReportedError) errorRef.current?.(error)
      }
      lastReportedError = error.message
    }
    const update = async () => {
      frame = 0
      if (!alive) return
      if (building) { again = true; return }
      const build = new AbortController()
      building = build
      let copying: typeof import('./elementCopy') | null = null
      try {
        copying = await import('./elementCopy')
        const copied = await copying.buildElementCopy(element, { exclude, signal: build.signal })
        if (!alive) return
        wrapper.replaceChildren(copied.root)
        wrapper.style.width = `${copied.size[0]}px`
        wrapper.style.height = `${copied.size[1]}px`
        if (!connection) connection = connectCapture(capture, wrapper, copied.size, { box: copied.box, resolution: resolutionRef.current, onError: error => errorRef.current?.(error) })
        else connection.setSize(copied.size, copied.box)
        applyCopyScrolls(copied.scrolls)
        activeConnection.current = connection
        connection.repaint()
        lastReportedError = ''
        // A running animation is the element moving on its own: followed
        // frame by frame only when live; its end is an event either way.
        if (liveRef.current && hasRunningMotion(element)) schedule()
      } catch (cause) {
        if (alive && !build.signal.aborted) fail(cause, copying)
      } finally {
        if (building === build) building = null
        if (again && alive) { again = false; schedule() }
      }
    }
    const schedule = () => { if (alive && !frame) frame = requestAnimationFrame(() => void update()) }
    const onEvent = (event: Event) => {
      if (!foreign(event.target)) schedule()
    }
    refresh.current = schedule
    const resize = new ResizeObserver(schedule)
    const subscriptions = new AbortController()
    resize.observe(element)
    // The element's own mutations are followed by the same law as a
    // Surface's content: when live, or as the answer to the user's input.
    // Everything observed OUTSIDE it below (stylesheets, ancestors, size,
    // fonts) is followed regardless, because it leaves the copy wrong.
    const input = createInputWindow(() => performance.now())
    const stopHearing = input.hear(element, { ignore: foreign })
    const mutations = new MutationObserver(records => {
      if (!liveRef.current && !input.isOpen()) return
      if (records.some(record => {
        const target = record.target instanceof Element ? record.target : record.target.parentElement
        return !foreign(target)
      })) schedule()
    })
    mutations.observe(element, { subtree: true, childList: true, attributes: true, characterData: true })
    const styles = new MutationObserver(schedule)
    styles.observe(document.head, { subtree: true, childList: true, attributes: true, characterData: true })
    for (let parent = element.parentElement; parent; parent = parent.parentElement) styles.observe(parent, { attributes: true })
    for (const event of EVENTS) element.addEventListener(event, onEvent, {capture:true,signal:subscriptions.signal})
    window.addEventListener('resize', schedule, {signal:subscriptions.signal})
    document.fonts?.addEventListener('loadingdone', schedule, {signal:subscriptions.signal})
    void update()
    return () => {
      alive = false
      building?.abort()
      cancelAnimationFrame(frame)
      resize.disconnect()
      mutations.disconnect()
      styles.disconnect()
      subscriptions.abort()
      stopHearing()
      refresh.current = () => {}
      connection?.dispose()
      activeConnection.current = null
      if (!connection) setCaptureUnavailable(capture, 'waiting')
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
