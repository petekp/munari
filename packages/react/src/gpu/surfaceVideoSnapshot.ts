// Video snapshot — the live player remains on the page while a visual copy
// supplies its decoded frames to the write-free preparation pass.

import type { DomTextureSource } from '@munari/core'
import { createVisualCopy, type VisualCopy } from '../primitives/domSnapshot'
import { observeSurfaceMutations } from './surfaceMutations'
import type { SurfaceStatusCode } from '../primitives/surface/surfaceStatus'

export interface SurfaceVideoSource {
  readonly video: HTMLVideoElement
  readonly source: string
  readonly provider: HTMLVideoElement['srcObject']
}

export interface SurfaceVideoSnapshot extends SurfaceVideoSource {
  readonly picture: HTMLImageElement | null
  readonly failed: boolean
  readonly width: number
  readonly height: number
  readonly intrinsicWidth: number
  readonly intrinsicHeight: number
  readonly dispose: () => void
  readonly syncStyle: () => void
  readonly watch: (repaint: () => void) => () => void
}

function hasUncertainVideoScale(style: CSSStyleDeclaration): boolean {
  const transformProperties = ['transform', 'scale', 'rotate', 'translate', 'perspective', 'clip-path', 'object-view-box']
  const transformed = transformProperties.some(property => {
    const value = style.getPropertyValue(property)
    return value !== '' && value !== 'none'
  })
  const zoom = style.getPropertyValue('zoom')
  return transformed || (zoom !== '' && zoom !== '1' && zoom !== 'normal')
}

function contentBoxSize(style: CSSStyleDeclaration): readonly [number, number] | null {
  if (!style.width.endsWith('px') || !style.height.endsWith('px')) return null
  const width = Number.parseFloat(style.width)
  const height = Number.parseFloat(style.height)
  if (style.boxSizing !== 'border-box') return [width, height]
  const sum = (values: readonly string[]) => values.reduce((total, value) => total + Number.parseFloat(value), 0)
  return [
    width - sum([style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth]),
    height - sum([style.paddingTop, style.paddingBottom, style.borderTopWidth, style.borderBottomWidth]),
  ]
}

function greatestCommonDivisor(a: number, b: number): number {
  let remaining = b
  let divisor = a
  while (remaining !== 0) {
    const remainder = divisor % remaining
    divisor = remaining
    remaining = remainder
  }
  return divisor
}

function pictureSize(video: HTMLVideoElement, root: HTMLElement, density: number): readonly [number, number] {
  const width = video.videoWidth
  const height = video.videoHeight
  const fullSize: readonly [number, number] = [width, height]
  const style = getComputedStyle(video)
  const fit = style.objectFit
  if (fit !== 'contain' && fit !== 'cover' && fit !== 'fill') return fullSize
  if (hasUncertainVideoScale(style) || style.imageRendering !== 'auto' || video.getAnimations().length > 0) return fullSize
  for (let ancestor = video.parentElement; ancestor; ancestor = ancestor.parentElement) {
    if (hasUncertainVideoScale(getComputedStyle(ancestor)) || ancestor.getAnimations().length > 0) return fullSize
    if (ancestor === root) break
  }
  const box = contentBoxSize(style)
  if (!box || !(box[0] > 0 && box[1] > 0)) return fullSize
  const widthRatio = box[0] * density / width
  const heightRatio = box[1] * density / height
  const ratio = fit === 'contain' ? Math.min(widthRatio, heightRatio) : Math.max(widthRatio, heightRatio)
  if (!(ratio > 0 && ratio < 1)) return fullSize
  const divisor = greatestCommonDivisor(width, height)
  const units = Math.ceil(ratio * divisor)
  return [width / divisor * units, height / divisor * units]
}

function videoRefusal(video: HTMLVideoElement): SurfaceStatusCode | null {
  if (video.controls) return 'video-controls'
  if (video.mediaKeys) return 'video-encrypted'
  if (video.error) return 'video-source-unavailable'
  return Array.from(video.textTracks).some(track => track.mode === 'showing') ? 'video-captions' : null
}

function hasVideoFrame(video: HTMLVideoElement): boolean {
  return video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth > 0 && video.videoHeight > 0
}

function sameSource(video: HTMLVideoElement, snapshot: SurfaceVideoSource): boolean {
  return snapshot.video === video && snapshot.source === video.currentSrc && snapshot.provider === video.srcObject
}

export function presentedVideosRefusal(root: HTMLElement, sources: readonly SurfaceVideoSource[]): SurfaceStatusCode | null {
  for (const video of root.querySelectorAll('video')) {
    const refusal = videoRefusal(video)
    if (refusal) return refusal
    if (!sources.some(source => sameSource(video, source))) return 'preparing'
  }
  return null
}

function watchVideoTracks(root: HTMLElement, change: () => void): () => void {
  const subscription = new AbortController()
  for (const video of root.querySelectorAll('video')) {
    for (const event of ['change', 'addtrack', 'removetrack']) {
      video.textTracks.addEventListener(event, change, { signal: subscription.signal })
    }
  }
  return () => subscription.abort()
}

function syncPictureStyle(video: HTMLVideoElement, picture: HTMLImageElement): void {
  const style = getComputedStyle(video)
  for (let index = 0; index < style.length; index++) {
    const property = style.item(index)
    picture.style.setProperty(property, style.getPropertyValue(property))
  }
}

async function decodePicture(video: HTMLVideoElement, canvas: HTMLCanvasElement, context: CanvasRenderingContext2D, needed: () => boolean): Promise<HTMLImageElement | null> {
  try {
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve))
    if (!blob || !needed()) return null
    const picture = video.ownerDocument.createElement('img')
    picture.src = URL.createObjectURL(blob)
    try {
      await picture.decode()
      return picture
    } catch {
      URL.revokeObjectURL(picture.src)
      return null
    }
  } catch {
    return null
  }
}

type FrameRefusal = 'video-cross-origin' | 'video-frame-unavailable'

function makeVideoSnapshot(video: HTMLVideoElement, size: readonly [number, number], onPrepared: () => void): SurfaceVideoSnapshot | FrameRefusal {
  const probe = video.ownerDocument.createElement('canvas')
  probe.width = 1
  probe.height = 1
  const testContext = probe.getContext('2d', { willReadFrequently: true })
  if (!testContext) return 'video-frame-unavailable'
  try {
    testContext.drawImage(video, 0, 0, 1, 1)
    testContext.getImageData(0, 0, 1, 1)
  } catch (error) {
    return error instanceof DOMException && error.name === 'SecurityError' ? 'video-cross-origin' : 'video-frame-unavailable'
  }
  const canvas = video.ownerDocument.createElement('canvas')
  canvas.width = size[0]
  canvas.height = size[1]
  const context = canvas.getContext('2d')
  if (!context) return 'video-frame-unavailable'
  const source = { video, source: video.currentSrc, provider: video.srcObject }
  let picture: HTMLImageElement | null = null
  let failed = false
  let disposed = false
  let encoding = false
  const needed = () => !disposed && sameSource(video, source)

  const prepare = async (onReady: () => void) => {
    if (encoding || disposed) return
    encoding = true
    const next = await decodePicture(video, canvas, context, needed).finally(() => { encoding = false })
    if (!next) {
      if (needed() && !picture) {
        failed = true
        canvas.width = 0
        onReady()
      }
      return
    }
    if (!needed()) {
      URL.revokeObjectURL(next.src)
      return
    }
    if (picture) {
      if (picture.isConnected) {
        syncPictureStyle(video, next)
        picture.replaceWith(next)
      }
      URL.revokeObjectURL(picture.src)
    }
    picture = next
    onReady()
  }
  void prepare(onPrepared)
  return {
    ...source,
    width: canvas.width,
    height: canvas.height,
    intrinsicWidth: video.videoWidth,
    intrinsicHeight: video.videoHeight,
    get picture() { return picture },
    get failed() { return failed },
    syncStyle() { if (picture) syncPictureStyle(video, picture) },
    dispose() {
      disposed = true
      if (picture) URL.revokeObjectURL(picture.src)
    },
    watch(repaint) {
      if (!('requestVideoFrameCallback' in video)) return () => {}
      let running = true
      const update = async () => {
        if (hasVideoFrame(video) && !videoRefusal(video) && sameSource(video, source)) await prepare(repaint)
        if (running) waiting = video.requestVideoFrameCallback(update)
      }
      let waiting = video.requestVideoFrameCallback(update)
      return () => {
        running = false
        video.cancelVideoFrameCallback(waiting)
      }
    },
  }
}

function readVideoSnapshots(
  root: HTMLElement,
  videos: readonly HTMLVideoElement[],
  density: number,
  previous: readonly SurfaceVideoSnapshot[],
  onPrepared: () => void,
): readonly SurfaceVideoSnapshot[] | FrameRefusal {
  const snapshots: SurfaceVideoSnapshot[] = []
  for (const video of videos) {
    const size = pictureSize(video, root, density)
    const prepared = previous.find(snapshot => (
      sameSource(video, snapshot) &&
      snapshot.intrinsicWidth === video.videoWidth && snapshot.intrinsicHeight === video.videoHeight &&
      snapshot.width === size[0] && snapshot.height === size[1]
    )) ?? makeVideoSnapshot(video, size, onPrepared)
    if (prepared === 'video-cross-origin' || prepared === 'video-frame-unavailable') {
      for (const snapshot of snapshots) if (!previous.includes(snapshot)) snapshot.dispose()
      return prepared
    }
    snapshots.push(prepared)
  }
  return snapshots
}

export interface VideoPreparation {
  readonly refusal: (pageHeld: boolean, density: number) => SurfaceStatusCode | null
  readonly copy: (source: DomTextureSource | null) => VisualCopy | null
  readonly enterScene: () => void
  readonly enterPage: () => void
  readonly cancel: () => void
  readonly observeTracks: () => void
  readonly dispose: () => void
}

export function createVideoPreparation(
  root: HTMLElement,
  update: () => void,
  invalidateSnapshot: () => void,
  refreshSnapshot: () => void,
): VideoPreparation {
  let snapshots: readonly SurfaceVideoSnapshot[] = []
  let presented: readonly SurfaceVideoSource[] = []
  let stopFrames: (() => void)[] = []
  const resizeObserver = new ResizeObserver(update)
  const stopDrawing = () => {
    resizeObserver.disconnect()
    for (const stop of stopFrames) stop()
    stopFrames = []
    for (const snapshot of snapshots) snapshot.dispose()
    snapshots = []
  }
  const updateLayout = () => { update(); refreshSnapshot() }
  const stopReading = observeSurfaceMutations(root, () => snapshots.length > 0, updateLayout, refreshSnapshot)
  let stopTracks = watchVideoTracks(root, update)
  const mediaEvents = ['loadeddata', 'encrypted', 'emptied', 'resize', 'seeked', 'error']
  for (const event of mediaEvents) root.addEventListener(event, update, true)

  return {
    refusal(pageHeld, density) {
      if (!pageHeld) return presentedVideosRefusal(root, presented)
      const videos = Array.from(root.querySelectorAll('video'))
      if (!videos.length) {
        if (snapshots.length) {
          stopDrawing()
          invalidateSnapshot()
        }
        return null
      }
      const refusal = videos.map(videoRefusal).find(Boolean)
      if (refusal) {
        stopDrawing()
        return refusal
      }
      if (videos.some(video => !hasVideoFrame(video))) {
        stopDrawing()
        return 'preparing'
      }
      const next = readVideoSnapshots(root, videos, density, snapshots, update)
      if (next === 'video-cross-origin' || next === 'video-frame-unavailable') {
        stopDrawing()
        return next
      }
      const unchanged = next.length === snapshots.length && next.every((snapshot, index) => snapshot === snapshots[index])
      if (!unchanged) {
        for (const stop of stopFrames) stop()
        stopFrames = []
        for (const snapshot of snapshots) if (!next.includes(snapshot)) snapshot.dispose()
        snapshots = next
        resizeObserver.disconnect()
        for (const snapshot of next) resizeObserver.observe(snapshot.video, { box: 'device-pixel-content-box' })
        invalidateSnapshot()
      }
      if (snapshots.some(snapshot => snapshot.failed)) return 'video-frame-unavailable'
      return snapshots.every(snapshot => snapshot.picture !== null) ? null : 'preparing'
    },
    copy(source) {
      const pictures = new Map<Element, Element>()
      for (const snapshot of snapshots) {
        const picture = snapshot.picture
        if (!picture) return null
        snapshot.syncStyle()
        pictures.set(snapshot.video, picture)
      }
      if (Array.from(root.querySelectorAll('video')).some(video => !pictures.has(video))) return null
      if (source && stopFrames.length === 0) {
        stopFrames = snapshots.map(snapshot => snapshot.watch(() => source.repaint({ immediate: true })))
      }
      return createVisualCopy(root, { replace: element => pictures.get(element) })
    },
    enterScene() {
      presented = snapshots.map(({ video, source, provider }) => ({ video, source, provider }))
      stopDrawing()
    },
    enterPage() {
      presented = []
      if (snapshots.every(snapshot => snapshot.picture !== null)) stopDrawing()
    },
    cancel: stopDrawing,
    observeTracks() {
      stopTracks()
      stopTracks = watchVideoTracks(root, update)
    },
    dispose() {
      stopReading?.()
      stopTracks()
      stopDrawing()
      for (const event of mediaEvents) root.removeEventListener(event, update, true)
    },
  }
}
