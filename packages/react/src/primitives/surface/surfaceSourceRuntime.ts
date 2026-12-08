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
  EMPTY_CHROME,
  MAX_TEXTURE_EDGE,
  chromeEquals,
  clampScale,
  clampTiers,
  createDomTextureSource,
  maxTier,
  measureSurfaceChrome,
  seedTier,
  tiersInRange,
  uploadNeedsRealloc,
  type DomPaintReceipt,
  type DomTextureSource,
  type PaintPlacement,
  type SurfaceChrome,
} from '@munari/core'
import type { SurfaceFinish } from './surfaceFinish'
import { adoptPicture, leavePicture, type TextureAllocation } from './surfaceLeftPicture'

/** Texture density policy, shaped like r3f's `dpr`. */
export type SurfaceResolution =
  | 'auto'
  | 'max'
  | number
  | readonly [min: number, max: number]

/** Source CSS pixels. */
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
  onPainted?(receipt: DomPaintReceipt): void
  onChrome?(chrome: SurfaceChrome): void
  /** The authored content root whose radius and shadows describe the surface. */
  chromeElement?(): HTMLElement
  /** Does a presenter draw the pad for this chrome? The store pads only then. */
  drawsPad?(chrome: SurfaceChrome): boolean
}

export interface SurfaceSourceRuntime {
  readonly source: DomTextureSource
  readonly element: HTMLElement
  texture(): THREE.CanvasTexture | null
  size(): SurfaceSize
  paintedSize(): readonly [number, number]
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
  setResolution(resolution: SurfaceResolution): void
  setLive(live: boolean): void
  setPixelRatio(ratio:number):void
  /** One presenter's LOD demand. The runtime rasterizes for the greediest. */
  proposeTier(key: number, tier: number | null): void
  proposeRaster(key:number,scale:SurfaceSize|null):void
  /** Ask `drawsPad` again, after a presenter's answer changed. */
  refreshPad(): void
  /** Advance capture one renderer frame. Returns true if anything changed. */
  frame(): boolean
  /** Has any paint succeeded and been marked for upload? */
  uploaded(): boolean
  dispose(): void
}

// GPU mipmaps sabotage text at reading range: trilinear blends in the
// box-filtered half-res mip whenever the footprint tips past 1:1. The tier
// ladder already IS the mip chain — CPU-side, distance-driven. Far tiers
// (≤0.5) keep mipmaps, because there a panel is small or oblique and
// anisotropy needs a chain to select from. A PINNED tier oversupplies at
// range by construction, so it always gets one.
function applyFilterPolicy(tex: THREE.Texture, tier: number, pinned: boolean) {
  const mips = pinned || tier <= 0.5
  if (tex.generateMipmaps !== mips) {
    tex.generateMipmaps = mips
    tex.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
    tex.needsUpdate = true
  }
}

/** Configure every source-format field before a DOM texture reaches a material. */
export function createDomSurfaceTexture(
  canvas: HTMLCanvasElement,
  tier: number,
  pinned: boolean,
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas)
  // Sampled encoded (decisions.md #5, platform.md #44). An sRGB view
  // decodes before it filters, and a moving card then differed from the
  // same card under a CSS transform on up to 10,759 px above Δ8, against
  // 1,822 sampled encoded.
  texture.colorSpace = THREE.NoColorSpace
  // Premultiplied from birth (decisions.md #5). Setting this after renderer
  // exposure can let the first upload use a different alpha interpretation
  // from every later one.
  texture.premultiplyAlpha = true
  texture.anisotropy = 8
  applyFilterPolicy(texture, tier, pinned)
  // Nothing to copy until the first paint arms an upload. Chrome cannot
  // read a capture canvas it has not painted: WebGPU logged "Browser fails
  // extracting valid resource from external image" for the constructor's
  // upload, 616 ms in, before the first paint (2026-10-10, Chrome 155).
  // Three still allocates storage here, which the ledger below assumes.
  texture.source.dataReady = false
  return texture
}

export function createSurfaceSourceRuntime(
  options: SurfaceSourceOptions,
): SurfaceSourceRuntime {
  let { size, resolution } = options
  let {pixelRatio}=options
  const { label, content, live = false, onError, onPainted, onChrome, chromeElement, drawsPad } = options

  const ladderFor = (r: SurfaceResolution, w: number, h: number) => {
    const ladder = Array.isArray(r) ? tiersInRange(DEFAULT_TIERS, r[0], r[1]) : DEFAULT_TIERS
    return clampTiers(ladder, w, h)
  }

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

  const source = createDomTextureSource(content, size[0], size[1], {
    label,
    // Pinned resolution starts at its final scale; auto/range starts at
    // the ladder tier nearest the renderer's pixel ratio — density ≈ dpr is
    // the right prior for a mesh that has never been projected.
    scale: pinned ?? seedTier(ladderFor(resolution, size[0], size[1]), pixelRatio),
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

  let chrome: SurfaceChrome = EMPTY_CHROME
  let lastPaintCount = -1
  let extraUploads = 0
  let pendingUploadGeneration = -1
  let uploadedGeneration = -1
  let pendingUploadRead = -1
  let uploadedRead = -1
  let pendingUploadReadAt: number | null = null
  let uploadedReadAt: number | null = null
  let paintReadAt: number | null = null
  // The placement of the pixels the texture holds or is about to receive,
  // taken when an upload is armed: the store can change before that upload.
  let shownPlacement: PaintPlacement = source.paintPlacement()
  let anyUpload = false
  const proposals = new Map<number, SurfaceSize>()
  let disposed = false

  texture.onUpdate = () => {
    uploadedGeneration = pendingUploadGeneration
    uploadedRead = pendingUploadRead
    uploadedReadAt = pendingUploadReadAt
  }

  const unsubscribePaint = source.subscribePaint((receipt) => onPainted?.(receipt))

  const readChrome = () => measureSurfaceChrome(chromeElement?.() ?? source.element)
  const padFor = (measured: SurfaceChrome) => (drawsPad?.(measured) ? measured.outset : 0)
  const measureChrome = () => {
    const next = readChrome()
    if (chromeEquals(chrome, next)) return
    chrome = next
    source.setPad(padFor(next))
    onChrome?.(next)
  }

  const syncStorage = () => {
    // Re-cutting storage now would free the left picture before anything replaces it.
    if (!texture || (carrying && !source.painted())) return
    // LOD and draw-time raster alignment can resize after frame() arms an
    // upload. Invalidate storage at that mutation too: waiting for the next
    // frame rejects a growing upload and leaves old pixels on screen (decision #48).
    const store = { width: source.canvas.width, height: source.canvas.height }
    const mips = pinned !== null || source.scale() <= 0.5
    if (!alloc) {
      alloc = { ...store, mips }
    } else if (uploadNeedsRealloc(alloc, store) || alloc.mips !== mips) {
      texture.dispose()
      applyFilterPolicy(texture, source.scale(), pinned !== null)
      alloc = { ...store, mips }
      // The capture carries its previous complete raster across a resize.
      // Upload that carried image even if auto paint was otherwise idle.
      pendingUploadGeneration = source.currentPaint()?.frame.generation ?? -1
      pendingUploadRead = source.currentPaint()?.read ?? -1
      pendingUploadReadAt = source.currentPaint()?.readAt ?? null
      shownPlacement = source.paintPlacement()
      if (source.painted()) texture.source.dataReady = true
      texture.needsUpdate = true
    }
    // uv 0..1 is the box for every material, the pad lies outside it, and
    // the box's CSS px land on the paint where the store holds it (#15, #97).
    // With flipY, texture v runs up from the store's bottom row.
    const { origin, pitch } = shownPlacement
    const [width, height] = source.size()
    texture.repeat.set((width * pitch[0]) / store.width, (height * pitch[1]) / store.height)
    texture.offset.set(origin[0] / store.width, 1 - origin[1] / store.height - texture.repeat.y)
  }

  // A re-cut moves the store after an upload may have been armed for the old one.
  const unsubscribeRecut = source.subscribeRecut(syncStorage)
  // Padded now, because a rasterizing engine starts its first capture on the
  // next microtask; the first frame() publishes the chrome.
  source.setPad(padFor(readChrome()))

  const upload = (shownReadAt: number | null) => {
    if (!source.painted() || !texture) return
    shownPlacement = source.paintPlacement()
    syncStorage()
    pendingUploadGeneration = source.currentPaint()?.frame.generation ?? -1
    pendingUploadRead = source.currentPaint()?.read ?? -1
    pendingUploadReadAt = shownReadAt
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
    let x=0,y=0
    for(const proposal of proposals.values()){x=Math.max(x,proposal[0]);y=Math.max(y,proposal[1])}
    const ladder=ladderFor(resolution,size[0],size[1])
    if(!proposals.size)x=y=seedTier(ladder,pixelRatio)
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
    paintedSize: () => source.paintedSize(),
    uploadedGeneration: () => uploadedGeneration,
    uploadedRead: () => uploadedRead,
    uploadedReadAt: () => uploadedReadAt,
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
    proposeTier(key, tier) {
      if (tier === null) proposals.delete(key)
      else proposals.set(key, [tier,tier])
      if (pinned === null) applyTier()
    },
    proposeRaster(key,scale){
      if(scale===null)proposals.delete(key);else proposals.set(key,scale)
      if(pinned===null)applyTier()
    },
    refreshPad: () => source.setPad(padFor(readChrome())),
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
      // Chrome first, so a pad it moves re-cuts the store before this upload,
      // and before the first paint, so that paint is already padded.
      const count = source.paintCount()
      if (count !== lastPaintCount || !source.painted()) measureChrome()
      if (count !== lastPaintCount) {
        lastPaintCount = count
        extraUploads = source.drawTrailsPaint ? 1 : 0
        // A trailing draw's first upload still holds the previous paint's pixels (decisions.md #66).
        const readAt = source.currentPaint()?.readAt ?? null
        upload(source.drawTrailsPaint ? paintReadAt : readAt)
        paintReadAt = readAt
        work = true
      } else if (extraUploads > 0) {
        extraUploads -= 1
        upload(source.currentPaint()?.readAt ?? null)
        work = true
      }
      return work
    },
    uploaded: () => anyUpload,
    dispose() {
      if (disposed) return
      disposed = true
      unsubscribePaint()
      unsubscribeRecut()
      if (texture) {
        texture.onUpdate = null
        if (alloc && (uploadedGeneration >= 0 || carrying)) {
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

/**
 * Is this paint the one to present: made at the density asked for, into the
 * store as it is cut now? A pad or density change re-cuts the store, and
 * until the paint for it lands the texture holds a carried raster.
 */
export function paintFillsStore(
  paint: DomPaintReceipt | null,
  [dx, dy]: readonly [number, number],
  store: { readonly width: number; readonly height: number },
): boolean {
  if (!paint) return false
  const [bw, bh] = paint.boxStore, [pw, ph] = paint.paintedSize
  return paint.storeSize[0] === store.width && paint.storeSize[1] === store.height &&
    Math.abs(bw - Math.round(pw * dx)) <= 1 && Math.abs(bh - Math.round(ph * dy)) <= 1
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
