// The DOM texture source — the contract every capture engine implements,
// and the parts none of them differ on.
//
// The law: a capture engine turns a live DOM subtree into pixels in a
// canvas and parks the subtree somewhere the browser lays it out. Those
// two things are all that vary. Adoption, the paint ledger, the receipt
// shape, the backing-store arithmetic and the size/scale API are the same
// whichever engine ran, so they live here and both sources are built on
// them.
//
// The fault that made this one module rather than two copies, 2026-09-10:
// the disposable snapDOM rig duplicated `recut`'s carry-forward, the
// receipt generation counter and the stats ledger. Each copy drifted in a
// different direction — one carried the old raster forward and one did
// not, so a resize under one engine kept its pixels and under the other
// flashed empty, with nothing in either file to say which was the law.
// A law with two homes is a law nobody can revise.
//
// Ownership: this module owns the canvas, the ledger and the arithmetic, and
// the parts of parking and change signalling that no engine varies. An engine
// owns how pixels arrive, which host it parks in, and what it does on a signal.

import { MAX_TEXTURE_EDGE } from './lodTier'
import { padTexels, storeForBox, type TextureStore } from './textureStorage'
import { allocateSourceId } from './sourceIdentity'
import { listenForAncestorMotion } from './ancestorMotion'
import { listenForPressedLook } from './pressedLook'
import { isRestoredScroll, PAINT_EVENTS } from './inputWindow'
import { isPageHoldTransition } from './pageHold'
import type { DomPaintReceipt } from './domPaintReceipt'
import type { DomTextureSourceOptions } from './domTextureSourceContract'
import { trackPaintStats, type PaintStats } from './paintStats'
import { shutHeldFaces } from './parkAway'
import { parkFrame } from './parking'
import { carryRaster, type PaintPlacement } from './rasterCarry'
import { capturePad, freshPlacement } from './capturePlacement'
import { measureSurfaceAnchors, UNMEASURED_ANCHORS, type SurfaceAnchorReading } from '../mapping/surfaceAnchors'

export { adoptContent } from './adoptContent'
export { captureContext, captureMemoryChosen } from './captureMemory'
export { liveSourceCount, paintStats, type PaintStats } from './paintStats'

// ── the contract ─────────────────────────────────────────────────────────

export { UnsupportedPlatformError } from './domTextureSourceContract'
export type { DomPaintReceipt, DomTextureSource, DomTextureSourceOptions } from './domTextureSourceContract'

// ── parking and change signals ───────────────────────────────────────────

/**
 * Call `onSignal` for everything that must be captured whatever `live` says:
 * the paint events on `element`, an ancestor's motion of a value `element`
 * shows (`ancestorMotion.ts`), a pressed look (`pressedLook.ts`), and a webfont arriving. A webfont that lands
 * after the first capture restyles every glyph under it, and nothing in the
 * subtree mutates to say so. One list serves every engine, so two engines
 * cannot answer a scroll or an arriving image differently. Aborting `signal`
 * removes every listener.
 */
export function listenForRepaintSignals(
  element: HTMLElement | Document,
  onSignal: (change: Event | MutationRecord) => void,
  signal: AbortSignal,
): void {
  const heard = (event: Event) => {
    if (!isRestoredScroll(event) && !isPageHoldTransition(event)) onSignal(event)
  }
  for (const event of PAINT_EVENTS) {
    element.addEventListener(event, heard, { capture: true, signal })
  }
  if (element instanceof HTMLElement) {
    listenForAncestorMotion(element, heard, signal)
    listenForPressedLook(element, onSignal, signal)
  }
  document.fonts?.addEventListener('loadingdone', onSignal, { signal })
}

// Sane bounds on the raw scale option — a caller error (negative, zero,
// absurdly large) shouldn't produce a degenerate or runaway canvas. Kept
// deliberately distinct from this package's paint/lodTier.ts `clampScale`:
// that one guards a *density* against a css-size-dependent texture-memory
// ceiling; this one just keeps the raw multiplier sane before anything
// has been measured.
function clampRawScale(k: number): number {
  return Number.isFinite(k) ? Math.min(8, Math.max(0.1, k)) : 1
}

// ── the shared source body ───────────────────────────────────────────────

/** The canvas, the ledger and the arithmetic every engine's source shares. */
export interface CaptureCanvas {
  readonly sourceId: number
  readonly canvas: HTMLCanvasElement
  readonly element: HTMLElement
  /** The element an engine draws: `element` inside the pad (`setPad`). */
  readonly frame: HTMLElement
  size: () => readonly [number, number]
  /** The pad around the box, CSS px on each axis: whole texels at the pitch the native replay will use. */
  pad: () => readonly [number, number]
  /** The texels the box covers in the store as it is now, inside the pad. */
  boxStore: () => readonly [number, number]
  /** Where the current paint lies in the store. */
  paintPlacement: () => PaintPlacement
  /** Where a paint of the store as cut now would lie (`replayPlacement`). */
  freshPlacement: () => PaintPlacement
  scale: () => number
  rasterScale: () => readonly [number, number]
  paintedSize: () => readonly [number, number]
  currentPaint: () => DomPaintReceipt | null
  /**
   * An engine calls this at the instant it reads the DOM; pass the result to
   * `completePaint`. It measures the anchors that paint's receipt carries.
   */
  beginRead: () => number
  nextRead: () => number
  /** An asynchronous draw must still belong to the current backing store. */
  acceptsRead: (read: number) => boolean
  subscribePaint: (listener: (receipt: DomPaintReceipt) => void) => () => void
  subscribeRecut: (listener: () => void) => () => void
  painted: () => boolean
  paintCount: () => number
  /**
   * Move the CSS box. Returns false when the whole-pixel box did not change;
   * a move inside it still asks for a paint.
   */
  setSize: (w: number, h: number) => boolean
  setPad: (outset: number) => boolean
  /** Move the requested density. Returns false when it did not change. */
  setRasterScale: (x: number, y: number) => boolean
  /**
   * Set both axes to a density the caller named. Same arithmetic as
   * `setRasterScale`, different reason: see `PaintReason`.
   */
  setScale: (k: number) => boolean
  /** Re-cut the store for the current box and density, exactly. */
  resettle: () => void
  /**
   * Record a completed paint: advance the ledger and publish a receipt.
   *
   * `paintedSize` is the CSS box this raster actually holds, which is the
   * box that was live when the engine STARTED — not when it finished. On a
   * synchronous engine those are the same instant; on an asynchronous one
   * the box can have moved twice in between, and a receipt naming the
   * current box would claim pixels that do not exist.
   *
   * `read` is the `beginRead()` this raster started with. Omit it for a
   * re-report of pixels already painted, which keeps the read they hold.
   * `placed` is where the paint lies if it does not fill the box.
   */
  completePaint: (
    paintedSize: readonly [number, number],
    changesDuringPaint: number,
    read?: number,
    placed?: PaintPlacement,
  ) => void
  /** A failure before canvas writes can preserve the last complete raster. */
  failPaint: (cause: unknown, pixelsRetained?: boolean) => void
  dispose: () => void
}

/**
 * Why the body is asking for a paint.
 *
 * An engine whose captures are cheap can ignore this and repaint on all
 * four. One whose captures cost tens of milliseconds cannot, and the four
 * are not equally affordable:
 *
 * - `box` — a layout resize. The subtree relaid out, so carried pixels are
 *   the wrong content.
 * - `lod` — the ladder moved the supply while a Surface moves. Fires every
 *   frame; the carry in `recut` reproduces it, because the same element box
 *   at a different store size is exactly the error the band exists to spend.
 * - `density` — a caller NAMED a density (`setScale`). Always exact, never
 *   the band (decisions.md #44): the caller said how many texels it wants,
 *   and a scene that names one at a phase boundary is asking to arrive at
 *   that density, not to arrive at the last one resampled.
 * - `rest` — the settle, cutting the store exact.
 *
 * `lod` is the only one worth skipping and the only one safe to skip.
 */
export type PaintReason = 'box' | 'lod' | 'density' | 'rest'

export interface CaptureCanvasOptions extends DomTextureSourceOptions {
  signal: AbortSignal
  /** The engine's name, for the stats ledger. */
  engine: string
  /** Where the frame is parked; the canvas itself when the engine draws the DOM into it. */
  host?: HTMLElement
  /** How the host stays unseen (`parkFrame`). */
  hidden: 'opacity:0' | 'visibility:hidden'
  /**
   * Ask the engine for a paint. Called whenever the box or the store moved,
   * so an engine never has to notice a re-cut for itself.
   */
  requestPaint: (reason: PaintReason) => void
  /**
   * Called before a re-cut moves a painted store. Takes off what the engine
   * drew over its raster, so the carry does not resample it, and returns what
   * draws it again.
   */
  liftOverlay?: (reason: PaintReason) => () => void
}

// The old binding settle counted 8 still frames: 67 ms at 120 Hz, 133 ms at
// 60 Hz. A timer needs no frame clock, so a demand canvas draws no frames
// just to wait.
const SETTLE_MS = 100
let sourceSeq = 0

export function createCaptureCanvas(
  element: HTMLElement,
  width: number,
  height: number,
  options: CaptureCanvasOptions,
): CaptureCanvas {
  const sourceId = allocateSourceId()
  const { label = `source-${sourceSeq++}`, engine, onError, requestPaint } = options
  // What the caller asked for, before the box had a say.
  let askedX = clampRawScale(options.scale ?? 1)
  let askedY = askedX
  // A request made as one number is granted as one number, against the long
  // edge, so content is not cut back on one axis only.
  let uniform = true

  // The density a request is granted: the request, cut back until the store
  // fits MAX_TEXTURE_EDGE. It is granted again whenever the box or the
  // request moves, because the fault was a bound applied once.
  // Measured 2026-09-26: a 390x844 source at density 3 grown to 3000 px tall
  // cut a 1170x9000 store, and a 50,000 px document clamped to 4096 px was
  // raised back to 5000 by `clampRawScale`'s floor (decisions.md #21).
  const granted = (): readonly [number, number] => {
    const fit = (asked: number, edge: number) => Math.min(asked, MAX_TEXTURE_EDGE / Math.max(1, edge))
    if (!uniform) return [fit(askedX, width), fit(askedY, height)]
    const k = fit(askedX, Math.max(width, height))
    return [k, k]
  }
  let [scaleX, scaleY] = granted()
  let scale = Math.max(scaleX, scaleY)

  // Rounding a granted edge can land one texel past the limit.
  const cut = (current: TextureStore | null) => {
    const store = storeForBox(width * scaleX, height * scaleY, 1, current)
    if (store === current) return store
    return {
      width: Math.min(MAX_TEXTURE_EDGE, store.width),
      height: Math.min(MAX_TEXTURE_EDGE, store.height),
    }
  }

  // The pad: whole texels of room around the box for ink the subtree paints
  // outside it (`padTexels`), each axis rounded on its own, and the CSS
  // padding that lands the box on them (`capturePad`).
  let outset = 0
  let box: TextureStore
  let inset: readonly [number, number] = [0, 0]
  let padCss: readonly [number, number] = [0, 0]
  const fit = (store: TextureStore) => {
    box = store
    inset = [padTexels(outset, store.width, width), padTexels(outset, store.height, height)]
    padCss = capturePad({ box: [width, height], store, inset })
    return [store.width + 2 * inset[0], store.height + 2 * inset[1]] as const
  }
  const pad = () => padCss

  const canvas = document.createElement('canvas')
  ;[canvas.width, canvas.height] = fit(cut(null))

  const fresh = () => freshPlacement({ box: [width, height], store: box, inset }, padCss)
  let placement = fresh()

  const host = options.host ?? canvas
  const { frame, lay: layOut } = parkFrame(element, host, options.hidden)
  const lay = () => layOut(width, height, ...pad())
  lay()

  let hasPixels = false
  let currentPaint: DomPaintReceipt | null = null
  let reads = 0
  let readAt: number | null = null
  let readAnchors: SurfaceAnchorReading = UNMEASURED_ANCHORS
  const paintSubscribers = new Set<(receipt: DomPaintReceipt) => void>()
  const recutSubscribers = new Set<() => void>()
  const stats: PaintStats = { label, paints: 0, errors: 0, scale, engine }
  const untrack = trackPaintStats(stats)

  // A restored 2D context starts transparent. An asynchronous raster can
  // finish after restoration even though it read the DOM before the loss.
  let firstValidRead = 0
  const { signal } = options
  const acceptsRead = (read: number) => !signal.aborted && read >= firstValidRead
  canvas.addEventListener('contextlost', () => {
    firstValidRead = Infinity
    hasPixels = false
    currentPaint = null
  }, { signal })
  canvas.addEventListener('contextrestored', () => {
    firstValidRead = reads + 1
    requestPaint('box')
  }, { signal })

  let settle: ReturnType<typeof setTimeout> | undefined

  // The only place the backing store moves. A layout resize asks here and
  // uses the density band; a new requested density cuts an exact store (#44).
  // Motion is approximate and rest is exact: a resize from rest cuts exact at
  // once, and SETTLE_MS after the last move the store is cut exact and a
  // 'rest' paint asked for, so an engine that skipped one delivers it (#15).
  //
  // Writing `canvas.width` CLEARS the store, and the engine's refill lands
  // after the frame that asked, so a re-cut carries the old raster over.
  const recut = (exact: boolean, reason: PaintReason) => {
    clearTimeout(settle)
    settle = reason === 'rest' ? undefined : setTimeout(recut, SETTLE_MS, true, 'rest')
    const [ix, iy] = inset
    const [w, h] = fit(cut(exact ? null : box))
    if (w !== canvas.width || h !== canvas.height || ix !== inset[0] || iy !== inset[1]) {
      // Only a painted canvas has a raster to carry; asking an unpainted one
      // for its context would fix its storage before the first draw.
      const target = fresh()
      const layOverlay = hasPixels ? options.liftOverlay?.(reason) : undefined
      const carried = hasPixels && carryRaster(canvas, w, h, placement, target)
      if (!carried) [canvas.width, canvas.height] = [w, h]
      placement = target
      layOverlay?.()
    }
    lay()
    for (const listener of [...recutSubscribers]) listener()
    requestPaint(reason)
  }

  // Returns false when the granted density did not move.
  const grant = () => {
    const [nx, ny] = granted()
    if (nx === scaleX && ny === scaleY) return false
    scaleX = nx
    scaleY = ny
    scale = Math.max(nx, ny)
    stats.scale = scale
    return true
  }

  const setDensity = (x: number, y: number, asOne: boolean, reason: PaintReason) => {
    askedX = clampRawScale(x)
    askedY = clampRawScale(y)
    uniform = asOne
    if (!grant()) return false
    recut(true, reason)
    return true
  }

  return {
    sourceId,
    canvas,
    element,
    frame,
    size: () => [width, height] as const,
    pad,
    boxStore: () => [box.width, box.height] as const,
    paintPlacement: () => placement,
    freshPlacement: fresh,
    scale: () => scale,
    rasterScale: () => [scaleX, scaleY] as const,
    paintedSize: () => currentPaint?.paintedSize ?? ([0, 0] as const),
    currentPaint: () => currentPaint,
    beginRead: () => {
      const time = globalThis.document?.timeline?.currentTime ?? null
      readAt = time === null ? null : Number(time)
      readAnchors = measureSurfaceAnchors(element, [width, height])
      return ++reads
    },
    nextRead: () => reads + 1,
    acceptsRead,
    painted: () => hasPixels,
    paintCount: () => stats.paints,
    subscribePaint: (listener) => {
      paintSubscribers.add(listener)
      let subscribed = true
      return () => {
        if (!subscribed) return
        subscribed = false
        paintSubscribers.delete(listener)
      }
    },
    subscribeRecut: (listener) => {
      recutSubscribers.add(listener)
      return () => recutSubscribers.delete(listener)
    },
    // Note `width = w` / `height = h`: the parameters are the closed-over
    // source of truth that setScale multiplies, so a resize that fails to
    // move them is silently undone by the very next LOD tier swap (measured
    // — the canvas snapped back to its birth size while its CSS box stayed
    // put, and the two stayed diverged for good).
    setSize: (w, h) => {
      // The box keeps its fraction, and the store holds as many rows as the
      // page gives the box. Rounded to a whole CSS px first, a form 214.17 px
      // tall got 642 rows at device scale 3, where the page draws 643, and its
      // bottom border lost a row (gate:handoff-fidelity, m2, 2026-12-25).
      const nw = Math.max(1, w)
      const nh = Math.max(1, h)
      if (nw === width && nh === height) return false
      width = nw
      height = nh
      grant()
      recut(settle === undefined, 'box')
      return true
    },
    setPad: (next) => {
      if (next === outset) return false
      outset = next
      recut(false, 'box')
      return true
    },
    setRasterScale: (x, y) => setDensity(x, y, false, 'lod'),
    setScale: (k) => setDensity(k, k, true, 'density'),
    resettle: () => recut(true, 'rest'),
    completePaint: (paintedSize, changesDuringPaint, read, placed) => {
      if (!acceptsRead(read ?? reads)) return
      hasPixels = true
      const generation = ++stats.paints
      // Carried pixels did not retry capture, so they cannot end a failure run.
      if (read !== undefined) {
        stats.lastError = undefined
        placement = placed ?? fresh()
      }
      const receipt: DomPaintReceipt = Object.freeze({
        frame: Object.freeze({ sourceId, generation }),
        paintedSize: Object.freeze([paintedSize[0], paintedSize[1]] as const),
        anchors: read === undefined ? currentPaint?.anchors ?? UNMEASURED_ANCHORS : read === reads ? readAnchors : UNMEASURED_ANCHORS,
        storeSize: Object.freeze([canvas.width, canvas.height] as const),
        boxStore: Object.freeze([box.width, box.height] as const),
        changesDuringPaint,
        read: read ?? currentPaint?.read ?? 0,
        readAt: read === undefined ? currentPaint?.readAt ?? null : read === reads ? readAt : null,
      })
      currentPaint = receipt
      for (const listener of [...paintSubscribers]) {
        try {
          listener(receipt)
        } catch (error) {
          queueMicrotask(() => globalThis.reportError(error))
        }
      }
    },
    failPaint: (cause, pixelsRetained = false) => {
      hasPixels &&= pixelsRetained
      stats.errors++
      const message = String(cause)
      const repeat = message === stats.lastError
      stats.lastError = message
      // Report each distinct message once (e.g. a cross-origin image failing
      // every async frame); `paintStats()` still counts every failure.
      if (!repeat && onError) {
        try {
          onError(cause instanceof Error ? cause : new Error(message))
        } catch (error) {
          queueMicrotask(() => globalThis.reportError(error))
        }
      }
    },
    dispose: () => {
      clearTimeout(settle)
      paintSubscribers.clear()
      recutSubscribers.clear()
      untrack()
      shutHeldFaces(host)
    },
  }
}
