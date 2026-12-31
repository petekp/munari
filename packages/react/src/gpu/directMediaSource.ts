// Direct media capture source — draws a live `<img>` or `<video>` straight
// into a premultiplied 2D backing store (`DomTextureSource`).
//
// Law: placement comes from `computeObjectFitPlacement` (`@munari/core`)
// snapped to device px inside a content-box clip; borders fill even-odd;
// `measureMediaBoxInRoot` keeps small/inline media at their layout box.
// Fault guards: failed loads emit typed refusals; a 1x1 `getImageData` probe
// catches taint synchronously; `<video>` runs `requestVideoFrameCallback` only
// while playing in scene (idle-zero after pause) and stays in `pageEl`.
// `<img>` parks `captureRoot` via `parkFrame`/`parkAway` for input & a11y.
//
// Ownership: `@petepetrash/munari/gpu`; loaded lazily via `lazyModule`.

import {
  MAX_TEXTURE_EDGE,
  allocateSourceId,
  parkAway,
  parkFrame,
  shutHeldFaces,
  type DomPaintReceipt,
  type DomTextureSource,
  type DomTextureSourceOptions,
  type PaintPlacement,
} from '@munari/core'
import { directMediaVideoRefusal, type DirectMediaElement, type DirectMediaKind } from './directMediaDetect'
import { drawDirectMediaFrame } from './directMediaDraw'
import { directMediaStyleKey } from './directMediaStyle'
import { ancestorMutationsAffectDirectMedia, rootMutationsAffectDirectMedia } from './directMediaWatch'
import type { SurfaceRefusalCode } from '../primitives/surface/surfaceStatus'

export interface DirectMediaSource extends DomTextureSource {
  readonly kind: DirectMediaKind
  readonly media: DirectMediaElement
  readonly refusal: () => SurfaceRefusalCode | null
  readonly ready: () => boolean
  readonly setInScene: (active: boolean) => void
}

export interface DirectMediaSourceOptions extends DomTextureSourceOptions {
  readonly captureRoot?: HTMLElement
  readonly onStatusChange?: () => void
  readonly onContentChange?: () => void
}

const ANCESTOR_FULL_CHECK_MS = 250

function clampRawScale(k: number): number {
  return Number.isFinite(k) ? Math.min(8, Math.max(0.1, k)) : 1
}

function mediaSourceKey(media: DirectMediaElement): string {
  if (media instanceof HTMLImageElement) return media.currentSrc || media.src
  return `${media.currentSrc}|${media.srcObject ? 'stream' : ''}`
}

type TaintResult = 'ok' | 'tainted' | 'unavailable'

function probeMediaReadable(media: DirectMediaElement): TaintResult {
  const probe = media.ownerDocument.createElement('canvas')
  probe.width = 1
  probe.height = 1
  const ctx = probe.getContext('2d', { willReadFrequently: true })
  if (!ctx) return 'unavailable'
  try {
    ctx.drawImage(media, 0, 0, 1, 1)
    ctx.getImageData(0, 0, 1, 1)
    return 'ok'
  } catch (error) {
    if (error instanceof DOMException && error.name === 'SecurityError') return 'tainted'
    return 'unavailable'
  }
}

export function createDirectMediaSource(
  media: DirectMediaElement,
  root: HTMLElement,
  kind: DirectMediaKind,
  initialWidth: number,
  initialHeight: number,
  options: DirectMediaSourceOptions = {},
): DirectMediaSource {
  const sourceId = allocateSourceId()
  const host = media.ownerDocument.createElement('div')
  const parked = kind !== 'video' && options.captureRoot
    ? parkFrame(options.captureRoot, host, 'opacity:0')
    : null
  const element = parked && options.captureRoot ? options.captureRoot : media.ownerDocument.createElement('div')
  const canvas = media.ownerDocument.createElement('canvas')
  const rootStyle = getComputedStyle(root)
  const mediaStyle = getComputedStyle(media)
  let width = Math.max(1, initialWidth)
  let height = Math.max(1, initialHeight)
  if (parked) {
    parkAway(host)
    parked.lay(width, height, 0, 0)
  }
  let askedX = clampRawScale(options.scale ?? 1)
  let askedY = askedX
  let scaleX = 1
  let scaleY = 1
  let inScene = false
  let disposed = false
  let hasPixels = false
  let paints = 0
  let reads = 0
  let currentPaint: DomPaintReceipt | null = null
  let currentRefusal: SurfaceRefusalCode | null = null
  let probedKey: string | null = null
  let probedResult: TaintResult = 'ok'
  let videoCallbackId = 0
  let activeVideo: HTMLVideoElement | null = null
  let lastStyleKey = ''
  let rootCheckQueued = false
  let ancestorCheckQueued = false
  let ancestorImmediate = false
  let lastAncestorStyleCheckMs = -Infinity
  let ancestorTimer: ReturnType<typeof setTimeout> | null = null

  const paintSubscribers = new Set<(receipt: DomPaintReceipt) => void>()
  const recutSubscribers = new Set<() => void>()
  const abort = new AbortController()

  const resizeStore = (notifyRecut: boolean) => {
    scaleX = Math.min(askedX, MAX_TEXTURE_EDGE / Math.max(1, width))
    scaleY = Math.min(askedY, MAX_TEXTURE_EDGE / Math.max(1, height))
    const nextW = Math.min(MAX_TEXTURE_EDGE, Math.max(1, Math.round(width * scaleX)))
    const nextH = Math.min(MAX_TEXTURE_EDGE, Math.max(1, Math.round(height * scaleY)))
    if (canvas.width !== nextW || canvas.height !== nextH) {
      canvas.width = nextW
      canvas.height = nextH
      if (notifyRecut) {
        for (const listener of [...recutSubscribers]) listener()
      }
    }
  }

  resizeStore(false)

  const setRefusal = (next: SurfaceRefusalCode | null) => {
    if (currentRefusal === next) return
    currentRefusal = next
    options.onStatusChange?.()
  }

  const checkReadable = (): SurfaceRefusalCode | null => {
    if (media instanceof HTMLImageElement) {
      if (!media.complete) return null
      if (media.naturalWidth <= 0 || media.naturalHeight <= 0) return 'unsupported-content'
    } else {
      const vidRefusal = directMediaVideoRefusal(media)
      if (vidRefusal) return vidRefusal
      if (media.readyState < media.HAVE_CURRENT_DATA || media.videoWidth <= 0 || media.videoHeight <= 0) return null
    }
    const key = mediaSourceKey(media)
    if (key !== probedKey) {
      probedKey = key
      probedResult = probeMediaReadable(media)
    }
    if (probedResult === 'tainted') {
      return media instanceof HTMLVideoElement ? 'video-cross-origin' : 'unsupported-content'
    }
    if (probedResult === 'unavailable') {
      return media instanceof HTMLVideoElement ? 'video-frame-unavailable' : 'unsupported-content'
    }
    return null
  }

  const isMediaReady = (): boolean => {
    if (media instanceof HTMLImageElement) return media.complete && media.naturalWidth > 0 && media.naturalHeight > 0
    return media.readyState >= media.HAVE_CURRENT_DATA && media.videoWidth > 0 && media.videoHeight > 0
  }

  const placement = (): PaintPlacement => {
    const fx = canvas.width / Math.max(1, width)
    const fy = canvas.height / Math.max(1, height)
    return { origin: [0, 0], footprint: [fx, fy], pitch: [fx, fy] }
  }

  const drawNow = (): void => {
    if (disposed) return
    const nextRefusal = checkReadable()
    setRefusal(nextRefusal)
    if (nextRefusal !== null || !isMediaReady()) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const read = ++reads
    const readAtRaw = globalThis.document?.timeline?.currentTime ?? null
    const readAt = readAtRaw === null ? null : Number(readAtRaw)
    const drew = drawDirectMediaFrame(
      ctx,
      root,
      media,
      width,
      height,
      canvas.width / Math.max(1, width),
      canvas.height / Math.max(1, height),
    )
    if (!drew) return
    lastStyleKey = directMediaStyleKey(root, media, width, height, rootStyle, mediaStyle)
    hasPixels = true
    const generation = ++paints
    const receipt: DomPaintReceipt = Object.freeze({
      frame: Object.freeze({ sourceId, generation }),
      paintedSize: Object.freeze([width, height] as const),
      anchors: Object.freeze({ status: 'measured' as const, boxes: Object.freeze({}) }),
      storeSize: Object.freeze([canvas.width, canvas.height] as const),
      boxStore: Object.freeze([canvas.width, canvas.height] as const),
      changesDuringPaint: 0,
      read,
      readAt,
    })
    currentPaint = receipt
    for (const listener of [...paintSubscribers]) listener(receipt)
  }

  const stopVideoLoop = () => {
    if (activeVideo && videoCallbackId !== 0) {
      activeVideo.cancelVideoFrameCallback(videoCallbackId)
    }
    videoCallbackId = 0
    activeVideo = null
  }

  const syncVideoLoop = () => {
    if (!(media instanceof HTMLVideoElement)) return
    const shouldRun = !disposed && inScene && !media.paused && !media.ended && 'requestVideoFrameCallback' in media
    if (!shouldRun) {
      stopVideoLoop()
      return
    }
    if (activeVideo === media && videoCallbackId !== 0) return
    stopVideoLoop()
    activeVideo = media
    const tick: VideoFrameRequestCallback = () => {
      if (disposed || activeVideo !== media) return
      drawNow()
      if (!disposed && inScene && !media.paused && !media.ended) {
        videoCallbackId = media.requestVideoFrameCallback(tick)
      } else {
        videoCallbackId = 0
        activeVideo = null
      }
    }
    videoCallbackId = media.requestVideoFrameCallback(tick)
  }

  const runFullCheck = () => {
    options.onContentChange?.()
    if (disposed) return
    const nextKey = directMediaStyleKey(root, media, width, height, rootStyle, mediaStyle)
    if (nextKey !== lastStyleKey) drawNow()
  }

  const scheduleRootCheck = () => {
    if (disposed || rootCheckQueued) return
    rootCheckQueued = true
    queueMicrotask(() => {
      rootCheckQueued = false
      if (disposed) return
      runFullCheck()
    })
  }

  const scheduleAncestorCheck = (kind: 'style' | 'attr') => {
    // Upgrade an already-queued style microtask when a discrete attribute arrives.
    if (kind === 'attr') ancestorImmediate = true
    if (disposed || ancestorCheckQueued) return
    ancestorCheckQueued = true
    queueMicrotask(() => {
      ancestorCheckQueued = false
      const immediate = ancestorImmediate
      ancestorImmediate = false
      if (disposed) return
      if (immediate) {
        if (ancestorTimer !== null) {
          clearTimeout(ancestorTimer)
          ancestorTimer = null
        }
        runFullCheck()
        return
      }
      const now = performance.now()
      if (now - lastAncestorStyleCheckMs >= ANCESTOR_FULL_CHECK_MS && ancestorTimer === null) {
        lastAncestorStyleCheckMs = now
        runFullCheck()
      } else if (ancestorTimer === null) {
        ancestorTimer = setTimeout(() => {
          ancestorTimer = null
          if (!disposed) {
            lastAncestorStyleCheckMs = performance.now()
            runFullCheck()
          }
        }, ANCESTOR_FULL_CHECK_MS)
      }
    })
  }

  const { signal } = abort
  if (media instanceof HTMLImageElement) {
    media.addEventListener('load', () => { probedKey = null; drawNow() }, { signal })
    media.addEventListener('error', () => { probedKey = null; setRefusal('unsupported-content') }, { signal })
  } else {
    for (const evt of ['loadeddata', 'canplay', 'seeked', 'resize', 'emptied', 'encrypted', 'error']) {
      media.addEventListener(evt, () => {
        if (evt === 'emptied' || evt === 'loadeddata' || evt === 'error') probedKey = null
        drawNow()
        syncVideoLoop()
      }, { signal })
    }
    for (const evt of ['play', 'playing', 'pause', 'ended']) {
      media.addEventListener(evt, () => {
        if (evt === 'play' || evt === 'playing') drawNow()
        syncVideoLoop()
      }, { signal })
    }
    for (const evt of ['change', 'addtrack', 'removetrack']) {
      media.textTracks.addEventListener(evt, () => {
        drawNow()
        syncVideoLoop()
      }, { signal })
    }
  }

  // Watch root mutations, ancestor attributes (filtered by directMediaWatch),
  // media box resizes, and transitions/animations so edits never leave stale pixels.
  const Observer = globalThis.MutationObserver
  const rootObserver = Observer ? new Observer((r) => { if (rootMutationsAffectDirectMedia(r)) scheduleRootCheck() }) : null
  rootObserver?.observe(root, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true })
  const ancestorObserver = Observer
    ? new Observer((r) => {
        const effect = ancestorMutationsAffectDirectMedia(r)
        if (effect !== 'none') scheduleAncestorCheck(effect)
      })
    : null
  if (ancestorObserver) {
    for (let node = root.parentElement; node !== null; node = node.parentElement) {
      ancestorObserver.observe(node, { attributes: true, attributeOldValue: true })
    }
  }
  const resizeObserver = globalThis.ResizeObserver ? new ResizeObserver(scheduleRootCheck) : null
  resizeObserver?.observe(media)
  root.addEventListener('transitionend', scheduleRootCheck, { signal, capture: true })
  root.addEventListener('animationend', scheduleRootCheck, { signal, capture: true })

  drawNow()

  return {
    kind,
    media,
    sourceId,
    canvas,
    host,
    element,
    drawTrailsPaint: false,
    drawsBrowserPaint: false,
    refusal: () => currentRefusal,
    ready: () => currentRefusal === null && hasPixels,
    setInScene(active) {
      if (inScene === active) return
      inScene = active
      if (inScene) drawNow()
      syncVideoLoop()
    },
    setHostPainted() {},
    repaint() {
      drawNow()
    },
    setLive() {},
    hearInput() {
      return () => {}
    },
    swapContent: (swap) => { swap(); return false },
    scale: () => Math.max(scaleX, scaleY),
    rasterScale: () => [scaleX, scaleY] as const,
    size: () => [width, height] as const,
    boxStore: () => [canvas.width, canvas.height] as const,
    paintPlacement: placement,
    paintedSize: () => currentPaint?.paintedSize ?? ([0, 0] as const),
    currentPaint: () => currentPaint,
    nextRead: () => reads + 1,
    subscribePaint(listener) {
      paintSubscribers.add(listener)
      return () => { paintSubscribers.delete(listener) }
    },
    subscribeRecut(listener) {
      recutSubscribers.add(listener)
      return () => { recutSubscribers.delete(listener) }
    },
    setScale(k) {
      const clamped = clampRawScale(k)
      if (clamped === askedX && clamped === askedY) return
      askedX = clamped
      askedY = clamped
      resizeStore(true)
      drawNow()
    },
    setRasterScale(x, y) {
      const nx = clampRawScale(x)
      const ny = clampRawScale(y)
      if (nx === askedX && ny === askedY) return
      askedX = nx
      askedY = ny
      resizeStore(true)
      drawNow()
    },
    setSize(w, h) {
      const nw = Math.max(1, w)
      const nh = Math.max(1, h)
      if (nw === width && nh === height) return
      width = nw
      height = nh
      parked?.lay(width, height, 0, 0)
      resizeStore(true)
      drawNow()
    },
    setPad() {
      return false
    },
    resettle() {
      resizeStore(true)
      drawNow()
    },
    painted: () => hasPixels,
    paintCount: () => paints,
    dispose() {
      if (disposed) return
      disposed = true
      abort.abort()
      if (ancestorTimer !== null) {
        clearTimeout(ancestorTimer)
        ancestorTimer = null
      }
      rootObserver?.disconnect()
      ancestorObserver?.disconnect()
      resizeObserver?.disconnect()
      stopVideoLoop()
      paintSubscribers.clear()
      recutSubscribers.clear()
      if (parked) {
        shutHeldFaces(host)
        if (element.parentElement === parked.frame) element.remove()
      } else {
        element.remove()
      }
      host.remove()
    },
  }
}
