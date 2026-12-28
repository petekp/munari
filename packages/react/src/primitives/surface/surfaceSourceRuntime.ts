// The source runtime — one live DOM subtree, its texture, and the pipeline
// between them, with no React and no mesh in it.
//
// The law: this runtime owns one public texture and any number of presenters.
// A visible mesh and a shadow or reflection can sample the same captured
// content without creating independent canvases and paint generations.
// A lit material's encoded GPU view reads this same capture canvas; it does
// not create another DOM source or paint stream.
//
// The fault that produced the shared allocation ledger, traced at the GL
// boundary 2026-08-04: three allocates texture storage IMMUTABLY at first
// upload and `texSubImage2D`s forever after, so an upload into storage cut
// for a different size either lands in one corner (a shrink) or is rejected
// outright with GL_INVALID_VALUE (a grow). Neither raises. On screen it is
// a mesh that is present, visible, colour-writing, correctly placed, and
// drawing nothing. The ledger is seeded at BIRTH rather than at first
// upload, because the renderer can reach a texture marked `needsUpdate` and
// bake storage before any upload runs.
//
// A runtime disposed after an upload leaves that picture to the next runtime
// of the same content element (`surfaceLeftPicture.ts`). The left picture
// proves nothing: `uploaded()` waits for this runtime's own upload.
//
// Ownership: this object owns capture, texture format, upload timing, LOD
// resolution, and chrome measurement. It owns no scene node, no material,
// and no React state. Presenters can change the requested raster density
// without creating another source.

import * as THREE from 'three'
import {
  DEFAULT_TIERS,
  MAX_TEXTURE_EDGE,
  clampScale,
  clampTiers,
  createDomTextureSource,
  maxTier,
  seedTier,
  tiersInRange,
  uploadNeedsRealloc,
  type DomPaintReceipt,
  type DomTextureSource,
  type PaintPlacement,
  type SurfaceChrome,
} from '@munari/core'
import { boxUvRect, createContentBoxHistory, type SurfaceContentBox } from './surfaceContentBoxes'
import type { SurfaceEdgeLight } from './edgeLightLaw'
import type { SurfaceFinish } from './surfaceFinish'
import { adoptPicture, leavePicture, type TextureAllocation } from './surfaceLeftPicture'
import { createSourcePad } from './surfaceSourcePad'
import { applyFilterPolicy, createDomSurfaceTexture, keepsMipmaps } from './surfaceSourceTexture'

export { paintFillsStore } from './surfaceSourceTexture'

/**
 * Texture pixels per CSS px. `'auto'` (default) follows the size a Surface is
 * drawn at, and the display's pixel ratio for an element or content capture.
 * `'max'` is the highest step, up to 6, that keeps the texture's edges within
 * 4096 px. A number fixes it, and `[min, max]` bounds it.
 */
export type SurfaceResolution =
  | 'auto'
  | 'max'
  | number
  | readonly [min: number, max: number]

/** `[width, height]` of the content, in CSS px. */
export type SurfaceSize = readonly [width: number, height: number]

/**
 * One part's live source, as every presenter of it sees it.
 *
 * Published to the HANDLE rather than to a React context, which is what
 * makes separated wiring work: a mesh in a scene tree holding only a handle
 * still finds the source a page tree declared, because the source announced
 * itself to the thing both trees hold.
 */
export interface SurfacePartPublication {
  readonly id: import('@munari/core').SurfacePartId
  readonly runtime: SurfaceSourceRuntime | null
  /** Does this part follow what its content does on its own? A crossing
   *  holds the motion of every part that does not. */
  readonly live: boolean
  readonly size: SurfaceSize
  readonly captureRoot: HTMLElement | null
  readonly pageRoot: HTMLElement | null
  readonly pageContent?: () => HTMLElement | null
  /** The Surface's finish, worn by every mesh of this part that brings no material. Absent: none. */
  readonly finish?: SurfaceFinish | null
  /** The Surface's edge light, drawn round every mesh of this part. Absent: none. */
  readonly edgeLight?: SurfaceEdgeLight | null
  /** The content root's measured radii and shadows. Absent or null: no paint has been measured yet. */
  readonly chrome?: SurfaceChrome | null
}

/** The page element this part's mesh is matched to: authored content when the page supplies it, else the page root. */
export function pageBoxOf(part: SurfacePartPublication | null | undefined): HTMLElement | null | undefined {
  return part?.pageContent?.() ?? part?.pageRoot
}

export interface SurfaceSourceOptions {
  label?: string
  /** The element to capture. Either a container this runtime fills, or an
   *  adopted node the caller assembled. */
  content: HTMLElement
  size: SurfaceSize
  resolution: SurfaceResolution
  /** See `DomTextureSourceOptions.live`. Default false. */
  live?: boolean
  pixelRatio: number
  onError(error: Error): void
  onChrome?(chrome: SurfaceChrome): void
  /** The authored content root whose radius and shadows describe the surface. */
  chromeElement?(): HTMLElement
  /** The renderer uploaded the texture, in a draw that binds it. */
  onUploaded?(): void
  /** Does a presenter draw the pad for this chrome? The store pads only then. */
  drawsPad?(chrome: SurfaceChrome): boolean
}

export interface SurfaceSourceRuntime {
  readonly source: DomTextureSource
  readonly element: HTMLElement
  texture(): THREE.CanvasTexture | null
  size(): SurfaceSize
  /** The paint currently uploaded, or null. */
  uploadedPaint(): DomPaintReceipt | null
  /** The generation of the paint currently uploaded, or -1. */
  uploadedGeneration(): number
  /** The DOM read the uploaded pixels hold, or -1. See `DomPaintReceipt.read`. */
  uploadedRead(): number
  /** When that read began, or null. See `DomPaintReceipt.readAt`. */
  uploadedReadAt(): number | null
  /** The read of the first capture that has not started. See `DomTextureSource.nextRead`. */
  nextRead(): number
  /** Every completed paint, for anchor transactions. */
  currentPaint(): DomPaintReceipt | null
  /** Ask for one capture of the content as it stands now. See `DomTextureSource.repaint`. */
  repaint(options?: { immediate?: boolean }): void
  subscribePaint(listener: (receipt: DomPaintReceipt) => void): () => void
  setSize(size: SurfaceSize): void
  /** The content's box inside the size box from the next capture on; null, the default, is the whole size box. uv 0..1 is that box. */
  setContentBox(box: SurfaceContentBox | null): void
  /** The content box of the paint that took DOM read `read`. */
  contentBoxFor(read: number): SurfaceContentBox | null
  setResolution(resolution: SurfaceResolution): void
  setLive(live: boolean): void
  setPixelRatio(ratio:number):void
  setPageRaster(scale: SurfaceSize | null): void
  /** One presenter's LOD demand. The runtime rasterizes for the greediest. */
  proposeTier(key: number, tier: number | null): void
  proposeRaster(key:number,scale:SurfaceSize|null):void
  /** Ask `drawsPad` again, after a presenter's answer changed. */
  refreshPad(): void
  /** Advance capture one renderer frame. Returns true if it owes another, which an upload of a caret alone does not. */
  frame(): boolean
  /** The scene shows the texture on `view`. See `SourceRetouches.shown`. */
  shownOn(view: Element): void
  /** Has any paint succeeded and been marked for upload? */
  uploaded(): boolean
  dispose(): void
}

export function createSurfaceSourceRuntime(
  options: SurfaceSourceOptions,
): SurfaceSourceRuntime {
  let { size, resolution } = options
  let {pixelRatio}=options
  const { label, content, live = false, onError, onUploaded, onChrome, chromeElement, drawsPad } = options

  // `'max'` and fixed numbers resolve to a single pinned scale; null means
  // dynamic. A number is clamped to the long-edge guard — with a warning,
  // because silently deviating from what the caller wrote is its own bug
  // and letting a 5000px canvas through is a worse one.
  const pinnedFor = (r: SurfaceResolution, w: number, h: number): number | null => {
    if (r === 'max') return maxTier(DEFAULT_TIERS, w, h)
    if (r === 'auto' || Array.isArray(r)) return null
    // SAFETY: the union's remaining arm. 'auto', 'max', and the range tuple
    // are all handled above, so what is left is the bare number.
    const authored = r as number
    const safe = clampScale(authored, w, h)
    if (safe !== authored) {
      console.warn(
        `[munari] Surface${label ? ` "${label}"` : ''}: resolution ${authored} exceeds ` +
          `the ${MAX_TEXTURE_EDGE}px long-edge texture guard at ${w}×${h} CSS px; ` +
          `clamped to ${safe}.`,
      )
    }
    return safe
  }

  let pinned = pinnedFor(resolution, size[0], size[1])

  // With no presenter asking, 'auto' is the exact device scale (decisions.md #44).
  const unaskedScale = () =>
    resolution === 'auto' ? clampScale(pixelRatio, size[0], size[1]) : seedTier(surfaceTierLadder(resolution, size[0], size[1]), pixelRatio)

  const source = createDomTextureSource(content, size[0], size[1], {
    label,
    scale: pinned ?? unaskedScale(),
    live,
    onError,
  })

  const adopted = adoptPicture(content, source.canvas)
  // Sampling a left picture: storage keeps its cut until the first upload.
  let carrying = adopted !== null
  let texture: THREE.CanvasTexture | null = adopted?.texture ?? createDomSurfaceTexture(
    source.canvas,
    source.scale(),
    pinned !== null,
  )

  // What the GPU texture storage was allocated FOR. Seeded here, not at the first
  // upload, because the allocation is armed here — see the module preamble.
  let alloc: TextureAllocation | null = adopted?.alloc ?? {
    width: source.canvas.width,
    height: source.canvas.height,
    mips: texture.generateMipmaps,
  }

  let lastPaintCount = -1
  let extraUploads = 0
  const retouchCount = () => source.retouches?.count() ?? 0
  // The retouches in the armed upload, and in the pixels the renderer holds.
  let armedRetouches = 0
  let uploadedRetouches = -1
  let pendingUploadPaint: DomPaintReceipt | null = null
  let uploadedPaint: DomPaintReceipt | null = null
  // The placement of the pixels the texture holds or is about to receive,
  // taken when an upload is armed: the store can change before that upload.
  let shownPlacement: PaintPlacement = source.paintPlacement()
  const contentBoxes = createContentBoxHistory()
  let anyUpload = false
  const proposals = new Map<number | 'page', SurfaceSize>()
  let releasingPage = false
  let disposed = false

  texture.onUpdate = () => {
    uploadedPaint = pendingUploadPaint
    uploadedRetouches = armedRetouches
    onUploaded?.()
  }

  const pad = createSourcePad(source, { chromeElement, drawsPad, onChrome, uploaded: () => anyUpload, uploadedRead: () => uploadedPaint?.read ?? -1 })
  let chromeDue = false

  const syncStorage = () => {
    // Re-cutting storage now would free the left picture, or the paint a pad
    // change keeps, before anything replaces it.
    if (!texture || (carrying && !source.painted()) || pad.holding()) return
    // LOD and draw-time raster alignment can resize after frame() arms an
    // upload. Invalidate storage at that mutation too: waiting for the next
    // frame rejects a growing upload and leaves old pixels on screen (decision #48).
    const store = { width: source.canvas.width, height: source.canvas.height }
    const mips = keepsMipmaps(source.scale(), pinned !== null)
    if (!alloc) {
      alloc = { ...store, mips }
    } else if (uploadNeedsRealloc(alloc, store) || alloc.mips !== mips) {
      texture.dispose()
      applyFilterPolicy(texture, source.scale(), pinned !== null)
      alloc = { ...store, mips }
      // The capture carries its previous complete raster across a resize.
      // Upload that carried image even if auto paint was otherwise idle.
      pendingUploadPaint = source.currentPaint()
      shownPlacement = source.paintPlacement()
      armedRetouches = retouchCount()
      if (source.painted()) texture.source.dataReady = true
      texture.needsUpdate = true
    }
    const [width, height] = source.size()
    const uv = boxUvRect(shownPlacement, store, contentBoxes.at(pendingUploadPaint?.read ?? -1) ?? { x: 0, y: 0, width, height })
    texture.repeat.set(...uv.repeat)
    texture.offset.set(...uv.offset)
  }

  // A re-cut moves the store after an upload may have been armed for the old one.
  const unsubscribeRecut = source.subscribeRecut(syncStorage)
  // Padded now, because a rasterizing engine starts its first capture on the
  // next microtask; the first frame() publishes the chrome.
  pad.refresh()

  const uploadPaint = () => {
    if (!source.painted() || !texture) return
    shownPlacement = source.paintPlacement()
    pendingUploadPaint = source.currentPaint()
    armedRetouches = retouchCount()
    syncStorage()
    texture.source.dataReady = true
    texture.needsUpdate = true
    anyUpload = true
    carrying = false
  }

  const applyTier = () => {
    if (pinned !== null) {
      source.setScale(pinned)
      syncStorage()
      return
    }
    let x = 0, y = 0
    for(const proposal of proposals.values()){x=Math.max(x,proposal[0]);y=Math.max(y,proposal[1])}
    const ladder=surfaceTierLadder(resolution,size[0],size[1])
    if (!proposals.size) x = y = unaskedScale()
    if(Array.isArray(resolution)){
      x=Math.min(ladder[ladder.length-1]!,Math.max(ladder[0]!,x))
      y=Math.min(ladder[ladder.length-1]!,Math.max(ladder[0]!,y))
    }
    source.setRasterScale(clampScale(x,size[0],1),clampScale(y,1,size[1]))
    syncStorage()
  }

  return {
    source,
    element: source.element,
    texture: () => texture,
    size: () => size,
    uploadedPaint: () => uploadedPaint,
    uploadedGeneration: () => uploadedPaint?.frame.generation ?? -1,
    uploadedRead: () => uploadedPaint?.read ?? -1,
    uploadedReadAt: () => uploadedPaint?.readAt ?? null,
    nextRead: () => source.nextRead(),
    currentPaint: () => source.currentPaint(),
    repaint: (options) => source.repaint(options),
    subscribePaint: (listener) => source.subscribePaint(listener),
    setSize(next) {
      if (next[0] === size[0] && next[1] === size[1]) return
      size = next
      const nextPinned = pinnedFor(resolution, size[0], size[1])
      // Before paint, for the same reason the host's declared size is: this
      // is the head of the capture pipeline (setSize → requestPaint →
      // onpaint → upload), and starting it a paint late costs a whole
      // generation. Measured on the knobs lab as a capture trailing the
      // live box by exactly one drag step, on every step of every drag.
      source.setSize(size[0], size[1])
      if (nextPinned !== pinned) {
        pinned = nextPinned
        applyTier()
      }
      syncStorage()
    },
    setContentBox(box) { contentBoxes.set(source.nextRead(), uploadedPaint?.read ?? -1, box) },
    contentBoxFor: read => contentBoxes.at(read),
    setPixelRatio(next){if(next===pixelRatio)return;pixelRatio=next;applyTier()},
    setResolution(next) {
      if (next === resolution) return
      resolution = next
      pinned = pinnedFor(resolution, size[0], size[1])
      applyTier()
      // Pinning can change mip allocation even at the same density.
      source.repaint()
    },
    setLive(next) {
      source.setLive(next)
    },
    setPageRaster(scale) {
      if (scale) {
        releasingPage = false
        proposals.set('page', scale)
        applyTier()
      } else if (proposals.has('page') && !releasingPage) {
        // Three submits after mesh.onAfterRender. Dropping the page's
        // density inside that callback can destroy an already bound texture.
        releasingPage = true
        queueMicrotask(() => {
          if (disposed || !releasingPage) return
          releasingPage = false
          proposals.delete('page')
          applyTier()
        })
      }
    },
    proposeTier(key, tier) {
      if (tier === null) proposals.delete(key)
      else proposals.set(key, [tier,tier])
      if (pinned === null) applyTier()
    },
    proposeRaster(key,scale){
      if(scale===null)proposals.delete(key);else proposals.set(key,scale)
      if(pinned===null)applyTier()
    },
    refreshPad: () => pad.refresh(),
    frame() {
      if (disposed || !texture) return false
      let work = false
      // Upload-on-paint: the engine already reports exactly when the
      // subtree's pixels changed, so idle sources cost nothing. One extra
      // upload after the counter stops covers a draw whose deferred resolve
      // trails the paint by up to a frame. A source whose draw does not trail
      // gets none: measured 2026-09-29, the extra upload copied the same
      // image a second time for every change (decisions.md #60).
      //
      // There is no upload-every-frame mode, and the measurement is why: the
      // one consumer set it during a continuous resize, and the compositor
      // already self-paints on every layout change (platform.md #2), so the
      // counter moves every frame anyway. `gate:knobs-resize` passes
      // identically either way (12.6px against 12.7px marker drift,
      // 2026-09-10). A mode that costs a whole capture per frame on an
      // asynchronous engine has to buy more than nothing.
      // Chrome first, so a pad it grows re-cuts the store before this upload,
      // and before the first paint, so that paint is already padded. The
      // paint for a new pad uploads before the store moves again, so a pad
      // that keeps changing still shows each paint captured for it. Its
      // chrome is read on the next frame: a re-cut now would replace the
      // canvas the renderer has yet to upload. A shrink moves the store
      // only once the renderer has uploaded a paint read after the chrome
      // shrank, including the extra upload of a draw that trails its paint.
      if (extraUploads === 0) pad.landShrink()
      const count = source.paintCount()
      if (pad.holding()) {
        // A paint wakes the frame that reads it; a commit needs the next frame.
        const wait = pad.wait()
        if (wait) return wait === 'commit'
        lastPaintCount = count
        extraUploads = source.drawTrailsPaint ? 1 : 0
        uploadPaint()
        chromeDue = true
        return true
      }
      if (chromeDue || count !== lastPaintCount || !source.painted()) {
        chromeDue = false
        pad.measure()
      }
      if (pad.holding()) return false
      if (count !== lastPaintCount) {
        lastPaintCount = count
        extraUploads = source.drawTrailsPaint ? 1 : 0
        uploadPaint()
        work = true
      } else if (extraUploads > 0) {
        extraUploads -= 1
        uploadPaint()
        work = true
      } else if (retouchCount() !== armedRetouches) {
        // The next blink waits for this draw, so it keeps no frame awake after it.
        uploadPaint()
      }
      return work
    },
    shownOn(view) {
      if (uploadedRetouches === retouchCount()) source.retouches?.shown(view)
    },
    uploaded: () => anyUpload,
    dispose() {
      if (disposed) return
      disposed = true
      unsubscribeRecut()
      if (texture) {
        texture.onUpdate = null
        if (alloc && (uploadedPaint !== null || carrying)) {
          // No upload may reach this storage until a successor's canvas paints.
          texture.source.dataReady = false
          leavePicture(content, { texture, alloc })
        } else texture.dispose()
      }
      texture = null
      source.dispose()
    },
  }
}

/** The LOD ladder a runtime would use at this size, for a presenter's proposal. */
export function surfaceTierLadder(
  resolution: SurfaceResolution,
  width: number,
  height: number,
): readonly number[] {
  const ladder = Array.isArray(resolution)
    ? tiersInRange(DEFAULT_TIERS, resolution[0], resolution[1])
    : DEFAULT_TIERS
  return clampTiers(ladder, width, height)
}
