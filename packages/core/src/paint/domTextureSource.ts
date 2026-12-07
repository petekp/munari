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
import { storeForBox, type TextureStore } from './textureStorage'
import { allocateSourceId } from './sourceIdentity'
import { isRestoredScroll, PAINT_EVENTS } from './inputWindow'
import type { DomPaintReceipt } from './domPaintReceipt'
import { captureContext } from './captureMemory'
import { trackPaintStats, type PaintStats } from './paintStats'
import { parkFrame } from './parking'

export { captureContext, captureMemoryChosen } from './captureMemory'
export { liveSourceCount, paintStats, type PaintStats } from './paintStats'

// ── the contract ─────────────────────────────────────────────────────────

export type { DomPaintReceipt } from './domPaintReceipt'

/**
 * One live DOM subtree, its pixels, and the node the engine parks it in.
 *
 * Every field here is engine-neutral. Nothing above this contract asks
 * which engine produced a source: the binding reads `host` to place the
 * parked node and `canvas` to make a texture, and that is the whole seam.
 */
export interface DomTextureSource {
  /** Stable identity shared with frame-backed sources. */
  readonly sourceId: number
  /** The 2D canvas receiving the rasterized DOM — feed this to CanvasTexture. */
  canvas: HTMLCanvasElement
  /**
   * The element the engine parks the content in — the node that wears the
   * presented pose, takes the page clip, and is docked next to the page
   * slot. The HTML-in-canvas engine parks the subtree INSIDE its canvas,
   * so there `host === canvas`; an engine that rasterizes a copy parks the
   * subtree in a plain container and its canvas is only pixel storage.
   *
   * The binding addresses this node and never the canvas, because the six
   * places that place a parked node have no other way to tell the two
   * apart — and a ride applied to a canvas that parks nothing moves pixels
   * the browser is not hit-testing, which looks correct and takes no input.
   */
  readonly host: HTMLElement
  /**
   * The live DOM element being rasterized. Mutate it; changes show up.
   * The source owns it — parsed from markup or adopted from the caller —
   * and `dispose()` takes it down with the host.
   */
  element: HTMLElement
  /**
   * Show or hide the host's own pixels, without disturbing layout, hit
   * testing, or capture.
   *
   * Which CSS property does that is the engine's business and nothing
   * else's: a canvas must use `visibility`, because an `opacity: 0` canvas
   * captures blank (platform.md #20); a container holding live DOM must
   * use `opacity`, because `visibility: hidden` would hide the subtree it
   * is parking. A source is born hidden — pixels a consumer did not ask
   * for landing at the viewport origin is a fault with no error attached.
   */
  setHostPainted: (painted: boolean) => void
  /**
   * True when a draw can reach `canvas` after its paint is counted.
   *
   * The HTML-in-canvas engine counts a paint inside `onpaint`, and the draw
   * it made there can resolve up to a frame later. A consumer that uploads
   * when the count moves has to upload once more after it stops. An engine
   * that draws a finished image and then counts the paint answers false: its
   * first upload holds the pixels, and a second one copies the same image
   * again (measured 2026-09-29, decisions.md #60).
   */
  readonly drawTrailsPaint: boolean
  /**
   * Force a repaint request (rarely needed — see paintCount).
   *
   * `immediate` is for a caller waiting on the answer: an engine that paces
   * its captures starts this one as soon as nothing else is running, rather
   * than after its gap. Measured 2026-09-13 on snapDOM, the gap alone held a
   * Surface's lift for about 150 ms of a 185 ms drag start (decisions.md #65).
   */
  repaint: (options?: { immediate?: boolean }) => void
  /**
   * Change whether the source follows what the content does on its own —
   * see `DomTextureSourceOptions.live`. Switching it on captures the state
   * the source stopped following at, so the picture is current from the
   * moment the flag is. An engine that follows everything for free ignores
   * it.
   */
  setLive: (live: boolean) => void
  /**
   * Treat the user's input on `root` as input on the content.
   *
   * A consumer that mirrors a page element into this source by hand — the
   * retained Surface keeps a copy of its page content current while the
   * page holds — has the user acting on a node the source's own element
   * never hears. Naming that node keeps the mirror's answer to the input
   * followed, exactly as a change on the element itself would be. Returns
   * the unlisten. An engine that follows everything for free ignores it.
   */
  hearInput: (root: HTMLElement) => () => void
  /**
   * The texture scale that was ASKED for, in backing-store px per CSS px.
   * The density delivered is `canvas.width / size()[0]`, which drifts inside
   * a band while the box moves (`storeForBox`) and is cut back at rest.
   */
  scale: () => number
  /** Requested raster density on each axis; scale() is their maximum. */
  rasterScale: () => readonly [number, number]
  /** Current CSS size of the subtree's layout box. */
  size: () => readonly [number, number]
  /** The texels the box covers in the store now, inside the pad. A re-cut moves it before any paint. */
  boxStore: () => readonly [number, number]
  /**
   * The CSS box (width, height) the subtree was laid out at when the last
   * COMPLETED paint replayed it — `[0, 0]` before any paint has succeeded.
   * Read at completion time, not at `setSize` time, and that ordering is
   * the whole point: `size()` reports the box a consumer just asked for,
   * this reports the box the delivered raster actually holds, and the gap
   * between the two IS the capture pipeline's lag (React state ->
   * `source.setSize` -> a paint request -> the engine's answer -> texture
   * upload). A consumer that blends the raster against live DOM has to know
   * the raster's own generation for exactly this reason. Blending a copy
   * from one layout generation over a page from a newer one reads as doubled
   * content, not as a soft mismatch —
   * observed as resize ghosting on 2026-08-08.
   */
  paintedSize: () => readonly [number, number]
  /** The last successful immutable paint receipt, or null before success. */
  currentPaint: () => DomPaintReceipt | null
  /**
   * The `read` of the first capture that has not started reading the DOM.
   * A receipt whose `read` is at least this holds the DOM as it is now or
   * later; a capture already running when this was taken never does.
   */
  nextRead: () => number
  /** Subscribe to successful paints. Failed paints do not notify. */
  subscribePaint: (listener: (receipt: DomPaintReceipt) => void) => () => void
  /**
   * Subscribe to store re-cuts. Each runs synchronously, after the store's
   * size and density have changed and before any frame shows them, so a
   * consumer placed for the store can follow it in the same task.
   */
  subscribeRecut: (listener: () => void) => () => void
  /**
   * Re-rasterize the subtree at `width×k`/`height×k` backing-store pixels.
   * This is a true re-render at the new density (sharper glyphs), not an
   * upscale. The host's CSS size stays pinned, so the subtree never
   * relayouts and DOM state (focus, caret, selection) is untouched. The
   * repaint rides the normal completion path: paintCount advances, so
   * upload-on-paint consumers need no extra plumbing.
   */
  setScale: (k: number) => void
  setRasterScale: (x: number, y: number) => void
  /**
   * Re-layout the subtree at a new CSS size, moving the host's CSS box and
   * the backing store together so the effective raster scale is unchanged.
   * Unlike `setScale` this DOES relayout the subtree — that is the point: a
   * content-fitted Surface hugs whatever the DOM measured. Rides the same
   * completion path. Callers holding a GPU texture must reallocate its storage
   * when the backing store moves — including here, and including a Surface
   * that resizes every frame, which is why the answer is a comparison at
   * upload time (`uploadNeedsRealloc`) rather than a mark taken here.
   */
  setSize: (w: number, h: number) => void
  /**
   * Make room for ink the subtree paints outside its box, such as an
   * outline or a shadow: `outset` CSS px on every side. The store grows by
   * whole texels around the box, and each receipt names the texels the box
   * covers (`DomPaintReceipt.boxStore`).
   */
  setPad: (outset: number) => void
  /**
   * Re-cut the backing store to EXACTLY the current box and density now,
   * ignoring the band `setSize` drifts inside. The source does this itself
   * once its box and density have been still for `SETTLE_MS`.
   */
  resettle: () => void
  /** True while the canvas holds a complete successful raster. */
  painted: () => boolean
  /**
   * Number of completed paints. A source requests no paint without a change
   * signal, and every completed paint advances this counter — so while it is
   * still, the subtree is visually quiescent, and the idle-zero gate reads
   * exactly that.
   *
   * What differs by engine is which changes signal. The compositor fires by
   * itself for anything that enters a paint record — DOM mutations,
   * transitions, paint-property animations, caret blink — and is blind to
   * compositor-side properties (animated opacity/transform) which are
   * invisible to `drawElementImage` too. An engine driven by observers sees
   * a different set: it needs no signal for a compositor-only animation
   * (which it would otherwise capture forever) and has none for a CSSOM
   * edit (which `repaint()` is the escape hatch for).
   */
  paintCount: () => number
  dispose: () => void
}

export interface DomTextureSourceOptions {
  /** Name for this source in the paint-stats registry — the key a
   *  diagnostics/instruments consumer reads it back by. */
  label?: string
  /** Initial texture scale (backing-store px per CSS px). Default 1. */
  scale?: number
  /**
   * Follow DOM mutations and running CSS motion. Default false.
   * Input, layout, and explicit repaint requests are followed independently.
   * Rasterized engines need repaint() after canvas/media pixel updates or
   * to wake a Web Animation started without an observed event. Live captures
   * use the period and gap in decisions.md #62.
   */
  live?: boolean
  /** Paint failures, normalized to an Error at the catch that produced
   *  them — so a consumer always has a message and a stack, whatever the
   *  platform threw. */
  onError?: (err: Error) => void
}

/**
 * Thrown when no installed capture engine can make a source here.
 *
 * The default engine rests on an origin trial, so "the trial is not here"
 * is a first-class answer and deserves a first-class error. Consumers that
 * want to degrade rather than crash should ask `supportsCapture()` (or
 * `captureEngine().available()`) BEFORE mounting a Surface — by the time
 * this throws, the honest answer was already available and simply never
 * requested.
 */
export class UnsupportedPlatformError extends Error {
  override readonly name = 'UnsupportedPlatformError'
}

// ── adoption ─────────────────────────────────────────────────────────────

/**
 * The subtree a source will rasterize: markup gets parsed, an element gets
 * **adopted**.
 *
 * Markup is the convenient door and stays the common one. Adoption exists
 * because some subtrees cannot survive a round trip through `innerHTML`.
 * A detached tree can contain cloned elements, padding that avoids the
 * border-box clip (platform.md #9), and injected styles. Serializing it would
 * throw away the constructed tree, and parsing it again would create a
 * different tree than the one the consumer measured.
 *
 * **Adoption is one-way, and only an unparented node may cross.**
 * `host.appendChild` MOVES a node — it does not copy it. An element that
 * is still in the consumer's page would be silently torn out of it,
 * mid-frame, with their layout reflowing around the hole and no error
 * anywhere to say why. That is precisely the shape of bug this kernel
 * refuses to leave findable-by-debugging: requiring the node to be
 * parentless makes it unwritable instead. A consumer who wants to capture
 * something they are still displaying passes `node.cloneNode(true)`.
 *
 * Once adopted the node belongs to the source: it is restyled
 * (`pointer-events`, `visibility`), it is relaid out inside the host's box,
 * and `dispose()` removes the host with the subtree still inside it.
 */
export function adoptContent(content: string | HTMLElement): HTMLElement {
  if (content instanceof HTMLElement) {
    if (content.parentNode) {
      throw new Error(
        'munari: createDomTextureSource adopts only an unparented element — ' +
          'the one handed over is still in a tree. Appending it here would MOVE ' +
          'it out of that tree, not copy it. Pass node.cloneNode(true) instead, ' +
          'or remove the node from its parent first if you meant to give it up.',
      )
    }
    return content
  }
  const host = document.createElement('div')
  host.innerHTML = content
  const first = host.firstElementChild
  return first instanceof HTMLElement ? first : host
}

// ── parking and change signals ───────────────────────────────────────────

/**
 * Call `onSignal` for everything that must be captured whatever `live` says:
 * the paint events on `element`, and a webfont arriving. A webfont that lands
 * after the first capture restyles every glyph under it, and nothing in the
 * subtree mutates to say so. One list serves every engine, so two engines
 * cannot answer a scroll or an arriving image differently. Aborting `signal`
 * removes every listener.
 */
export function listenForRepaintSignals(
  element: HTMLElement | Document,
  onSignal: (event: Event) => void,
  signal: AbortSignal,
): void {
  const heard = (event: Event) => {
    if (!isRestoredScroll(event)) onSignal(event)
  }
  for (const event of PAINT_EVENTS) {
    element.addEventListener(event, heard, { capture: true, signal })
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
  /** The pad around the box, CSS px on each axis: whole texels at the store's pitch. */
  pad: () => readonly [number, number]
  /** The texels the box covers in the store as it is now, inside the pad. */
  boxStore: () => readonly [number, number]
  scale: () => number
  rasterScale: () => readonly [number, number]
  paintedSize: () => readonly [number, number]
  currentPaint: () => DomPaintReceipt | null
  /** An engine calls this at the instant it reads the DOM; pass the result to `completePaint`. */
  beginRead: () => number
  nextRead: () => number
  subscribePaint: (listener: (receipt: DomPaintReceipt) => void) => () => void
  subscribeRecut: (listener: () => void) => () => void
  painted: () => boolean
  paintCount: () => number
  /**
   * Move the CSS box. Returns false when the whole-pixel box did not change;
   * a move inside it still asks for a paint.
   */
  setSize: (w: number, h: number) => boolean
  setPad: (outset: number) => void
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
   */
  completePaint: (
    paintedSize: readonly [number, number],
    changesDuringPaint: number,
    read?: number,
  ) => DomPaintReceipt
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
  // outside it, and the CSS padding that lands the box on those texels at
  // the store's own pitch. Each axis rounds on its own.
  let outset = 0
  let box: TextureStore
  let inset: readonly [number, number] = [0, 0]
  const fit = (store: TextureStore) => {
    box = store
    const edge = (texels: number, css: number) =>
      Math.max(0, Math.min(Math.ceil((outset * texels) / css - 1e-6), (MAX_TEXTURE_EDGE - texels) >> 1))
    inset = [edge(store.width, width), edge(store.height, height)]
    return [store.width + 2 * inset[0], store.height + 2 * inset[1]] as const
  }
  const pad = () => [(inset[0] * width) / box.width, (inset[1] * height) / box.height] as const

  const canvas = document.createElement('canvas')
  ;[canvas.width, canvas.height] = fit(cut(null))

  const { frame, lay: layOut } = parkFrame(element, options.host ?? canvas, options.hidden)
  const lay = () => layOut(width, height, ...pad())
  lay()

  // The box as measured, before rounding.
  let measuredW = width
  let measuredH = height
  let hasPixels = false
  let currentPaint: DomPaintReceipt | null = null
  let reads = 0
  let readAt: number | null = null
  const paintSubscribers = new Set<(receipt: DomPaintReceipt) => void>()
  const recutSubscribers = new Set<() => void>()
  const stats: PaintStats = { label, paints: 0, errors: 0, scale, engine }
  const untrack = trackPaintStats(stats)

  let settle: ReturnType<typeof setTimeout> | undefined

  // The only place the backing store moves. A layout resize asks here and
  // uses the density band; a new requested density cuts an exact store (#44).
  // Motion is approximate and rest is exact: SETTLE_MS after the last move the
  // store is cut exact and a 'rest' paint asked for, so an engine that skipped
  // a paint while moving delivers one (#15).
  //
  // Writing `canvas.width` CLEARS the store, and the engine's refill lands
  // after the frame that asked. So a re-cut draws the old box onto the new
  // one: a frame of wrong sharpness, not a blank frame. It copies through a
  // scratch canvas, since the resize destroys the pixels.
  const recut = (exact: boolean, reason: PaintReason) => {
    clearTimeout(settle)
    if (reason !== 'rest') settle = setTimeout(recut, SETTLE_MS, true, 'rest')
    const was = box, [ix, iy] = inset
    const [w, h] = fit(cut(exact ? null : box))
    if (w !== canvas.width || h !== canvas.height || ix !== inset[0] || iy !== inset[1]) {
      let keep: HTMLCanvasElement | null = null
      // Only a painted canvas has a raster to carry; asking an unpainted one
      // for its context would fix its storage before the first draw. A DOM
      // stub with no rasterizer (happy-dom) has nothing to carry.
      const ctx = hasPixels ? captureContext(canvas) : null
      if (ctx && 'drawImage' in ctx) {
        const scratch = document.createElement('canvas')
        scratch.width = canvas.width
        scratch.height = canvas.height
        const kctx = captureContext(scratch)
        if (kctx && 'drawImage' in kctx) {
          kctx.drawImage(canvas, 0, 0)
          keep = scratch
        }
      }
      canvas.width = w
      canvas.height = h
      if (keep && ctx) {
        const sx = box.width / was.width, sy = box.height / was.height
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.drawImage(keep, inset[0] - ix * sx, inset[1] - iy * sy, keep.width * sx, keep.height * sy)
      }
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
    scale: () => scale,
    rasterScale: () => [scaleX, scaleY] as const,
    paintedSize: () => currentPaint?.paintedSize ?? ([0, 0] as const),
    currentPaint: () => currentPaint,
    beginRead: () => {
      const time = globalThis.document?.timeline?.currentTime ?? null
      readAt = time === null ? null : Number(time)
      return ++reads
    },
    nextRead: () => reads + 1,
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
      const moved = w !== measuredW || h !== measuredH
      measuredW = w
      measuredH = h
      const nw = Math.max(1, Math.round(w))
      const nh = Math.max(1, Math.round(h))
      // The store keeps its size, but the content inside it is laid out anew.
      // Measured 2026-12-06 at device scale 2: a form grown from 187.5 to
      // 188 px asked for no paint, and the scene kept the old bottom border a
      // device row high, 1,356 pixels off the page at landing.
      if (nw === width && nh === height) {
        if (moved) requestPaint('box')
        return false
      }
      width = nw
      height = nh
      grant()
      recut(false, 'box')
      return true
    },
    setPad: (next) => {
      if (next === outset) return
      outset = next
      recut(false, 'box')
    },
    setRasterScale: (x, y) => setDensity(x, y, false, 'lod'),
    setScale: (k) => setDensity(k, k, true, 'density'),
    resettle: () => recut(true, 'rest'),
    completePaint: (paintedSize, changesDuringPaint, read) => {
      hasPixels = true
      stats.paints++
      // Carried pixels did not retry capture, so they cannot end a failure run.
      if (read !== undefined) stats.lastError = undefined
      const generation = (currentPaint?.frame.generation ?? 0) + 1
      const receipt: DomPaintReceipt = Object.freeze({
        frame: Object.freeze({ sourceId, generation }),
        paintedSize: Object.freeze([paintedSize[0], paintedSize[1]] as const),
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
      return receipt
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
    },
  }
}
