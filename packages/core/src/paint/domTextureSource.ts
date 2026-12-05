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
import { storeForBox } from './textureStorage'
import { allocateSourceId } from './sourceIdentity'
import { isRestoredScroll, PAINT_EVENTS } from './inputWindow'
import type { DomPaintReceipt } from './domPaintReceipt'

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
   * Lay the content out `x`, `y` CSS px from the store's corner, and cut
   * the store to cover the box from there.
   *
   * The page snaps a box's painted edges to device pixels and lays its
   * content out from the unsnapped position, so text inside a box at a
   * fractional offset sits on a different sub-pixel than text in a capture
   * laid out from a whole pixel. A consumer that places the store on the
   * page's snapped corner passes the signed distance from that corner to the
   * box (`pagePixelPhase`), and the capture's text then lands on the page's
   * device pixels. Measured 2026-12-05, headless Chrome 159 at real device
   * scales 1 and 2: a form at a top of N.5 or N.75 px differed from its page
   * pixels in 1,302 to 2,543 px laid out from a whole pixel, and in the 8
   * (scale 1) or 36 (scale 2) single-level pixels a whole-pixel form shows
   * with the phase.
   */
  setPhase: (x: number, y: number) => void
  /**
   * The CSS box `host` is laid out at: the store the box and phase cut
   * exactly, over the density. It is wider than `size()` by the phase and
   * by the store's rounding, so a consumer that scales the host onto the
   * page divides by this box, never by `size()`.
   */
  hostSize: () => readonly [number, number]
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
 * Marks every engine's parked host, so a page-wide capture can leave it out.
 *
 * The parked node sits in `document.body` at the viewport origin holding a
 * live copy of a Surface's DOM. A `useElementCapture` of `document.body`
 * would otherwise copy it into its own snapshot — the Surface's content
 * appearing a second time, stacked at the corner of the page. The native
 * engine parks a `<canvas>`, which element capture already refuses on its
 * own; an engine that parks a plain container needs the marker to be
 * refused for the same reason.
 */
export const PARKED_HOST_ATTRIBUTE = 'data-munari-parked'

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

// ── the paint-stats registry ─────────────────────────────────────────────

/** One live source's paint ledger, as `paintStats()` reports it. */
export interface PaintStats {
  label: string
  paints: number
  errors: number
  /** Current LOD texture scale (backing-store px per CSS px). */
  scale: number
  /** The engine that produced these paints. */
  engine: string
  lastError?: string
}

// Every live source registers here; dispose removes it. The registry holds
// the source's OWN ledger objects (paintCount() reads the same `paints`
// field), so there is exactly one counter per source and the two views can
// never disagree.
//
// Per-source paint counters are the only way to see multi-Surface paint
// behavior at all — parked hosts all stack at the same fixed position,
// occluding each other, and a source whose `paints` stalls while siblings
// advance is starved. `stats()` is a kernel seam: `[]` after a lifecycle is
// the canonical nothing-left-painting proof, and `paints` deltas are the
// idle-zero gate's raw feed. No `window.__threeUI`-style global exists —
// the kernel stamps nothing on `window`; consumers import `paintStats` and
// hang it wherever their console story wants it.
const registry = new Set<PaintStats>()
let sourceSeq = 0

/**
 * Snapshot of every live source's paint ledger, as copies — mutating a
 * returned entry changes nothing. `[]` means nothing is left painting:
 * after a full lifecycle it is the proof of cleanup, and during idle it is
 * the proof of quiescence (paints deltas at zero are the idle-zero gate's
 * raw feed).
 */
export function paintStats(): PaintStats[] {
  return Array.from(registry, (s) => ({ ...s }))
}

/** How many sources are alive — the dev warning for a late engine swap. */
export function liveSourceCount(): number {
  return registry.size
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

/** The element an engine draws, and the offset of the content inside it. */
export interface PhaseFrame {
  readonly frame: HTMLElement
  /** Lay the content out `x`, `y` CSS px from the frame's corner. */
  place: (x: number, y: number) => void
  /** Put the content's own margins back. */
  release: () => void
}

/**
 * Wrap `element` in the frame an engine draws, so `setPhase` can move the
 * content inside the capture. A drawn element's own margin does not move it
 * in its capture: on 2026-12-05 a margin on the element passed to
 * `drawElementImage` changed no pixel, and the same margin on its child moved
 * the text onto the page's device pixels. `flow-root` keeps a negative
 * margin from collapsing through the frame.
 */
export function createPhaseFrame(element: HTMLElement): PhaseFrame {
  const frame = document.createElement('div')
  frame.style.display = 'flow-root'
  frame.appendChild(element)
  const { marginLeft, marginTop } = element.style
  return {
    frame,
    place: (x, y) => {
      element.style.marginLeft = x === 0 ? marginLeft : `${x}px`
      element.style.marginTop = y === 0 ? marginTop : `${y}px`
    },
    release: () => {
      element.style.marginLeft = marginLeft
      element.style.marginTop = marginTop
    },
  }
}

/**
 * Park `element` inside `host`, and `host` in the body: fixed at the viewport
 * origin, behind the page, at the CSS box `width`×`height`. `hidden` is the
 * one declaration an engine chooses for keeping the host unseen — a canvas
 * must use `visibility:hidden` and a container holding live DOM `opacity:0`
 * (see `DomTextureSource.setHostPainted`).
 *
 * The host is `pointer-events: none` so real hit-testing never wanders into
 * the parked subtree, but that value inherits and the forwarder's own hit
 * test reads the computed one. Left alone, every element in every Surface
 * would read as clear glass and nothing would ever be hittable — so the
 * element re-roots the cascade, and the same for `visibility`.
 */
export function parkHost(
  host: HTMLElement,
  element: HTMLElement,
  width: number,
  height: number,
  hidden: 'opacity:0' | 'visibility:hidden',
): void {
  host.style.cssText =
    `position:fixed;left:0;top:0;z-index:-1;pointer-events:none;${hidden};` +
    `width:${width}px;height:${height}px;`
  host.setAttribute(PARKED_HOST_ATTRIBUTE, '')
  element.style.pointerEvents = 'auto'
  element.style.visibility = 'visible'
  host.appendChild(element)
  document.body.appendChild(host)
}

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

// ── capture canvas memory ────────────────────────────────────────────────

/**
 * Where a capture canvas keeps its pixels. `'cpu'` is the 2D context's
 * `willReadFrequently` storage.
 *
 * On a software WebGPU adapter Chrome uploads a GPU-backed canvas by
 * reading it back through the GPU process, behind every frame still queued
 * there. One Genie upload blocked the page for 299–564 ms on a hosted Linux
 * runner, and the same upload from CPU storage took 0–6 ms (measured
 * 2026-10-09, Chrome 155, SwiftShader). On a GPU with shared memory the
 * GPU-backed upload is cheap: 0.1 ms against 3 ms for a 1200×800
 * canvas on an M4 Max. A context's storage is fixed at creation, so it's
 * chosen before a capture canvas draws.
 *
 * Checked at first capture before `SurfaceCanvas` requests its adapter (Linux
 * container, Genie's four canvases beat the renderer by 120 ms, 2026-10-09).
 */
type CaptureCanvasMemory = 'gpu' | 'cpu'

let captureMemory: CaptureCanvasMemory | null = null
let choosing: Promise<void> | null = null

// Past this, captures take GPU storage (decisions.md #74). A Linux container's
// emulated adapter took 1.1 s (2026-10-09).
const ADAPTER_WAIT_MS = 3000

async function chooseCaptureMemory(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const gpu = globalThis.navigator?.gpu
    if (!gpu) {
      captureMemory = 'gpu'
      return
    }
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ADAPTER_WAIT_MS)
    })
    const adapter = await Promise.race([gpu.requestAdapter().catch(() => null), timeout])
    captureMemory = adapter?.info?.isFallbackAdapter ? 'cpu' : 'gpu'
  } catch {
    captureMemory = 'gpu'
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Settles once capture storage is chosen, starting the choice if nothing has
 * asked yet. Null when the choice is already made.
 */
export function captureMemoryChosen(): Promise<void> | null {
  choosing ??= chooseCaptureMemory()
  return captureMemory ? null : choosing
}

/**
 * The capture canvas's 2D context. Every engine reaches its canvas through
 * this, so the first call is the one that fixes the storage. Null until
 * `captureMemoryChosen()` has settled.
 */
export function captureContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  if (captureMemoryChosen()) return null
  return canvas.getContext('2d', captureMemory === 'cpu' ? { willReadFrequently: true } : undefined)
}

// ── the shared source body ───────────────────────────────────────────────

/** The canvas, the ledger and the arithmetic every engine's source shares. */
export interface CaptureCanvas {
  readonly sourceId: number
  readonly canvas: HTMLCanvasElement
  readonly element: HTMLElement
  size: () => readonly [number, number]
  scale: () => number
  rasterScale: () => readonly [number, number]
  paintedSize: () => readonly [number, number]
  currentPaint: () => DomPaintReceipt | null
  /** An engine calls this at the instant it reads the DOM; pass the result to `completePaint`. */
  beginRead: () => number
  nextRead: () => number
  subscribePaint: (listener: (receipt: DomPaintReceipt) => void) => () => void
  painted: () => boolean
  paintCount: () => number
  /** Move the CSS box. Returns false when the size did not actually change. */
  setSize: (w: number, h: number) => boolean
  /** Move the content's offset in the store. Returns false when it did not change. */
  setPhase: (x: number, y: number) => boolean
  /**
   * The CSS box the host is laid out at: the store this box and phase cut
   * exactly, over the density, so a host of this size replays at the density
   * the store was cut for.
   */
  hostSize: () => readonly [number, number]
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

  // Where the content sits in the store, CSS px (`setPhase`).
  let phaseX = 0
  let phaseY = 0

  // Rounding a granted edge can land one texel past the limit.
  const cut = (current: { width: number; height: number } | null) => {
    const store = storeForBox((width + phaseX) * scaleX, (height + phaseY) * scaleY, 1, current)
    if (store === current) return store
    return {
      width: Math.min(MAX_TEXTURE_EDGE, store.width),
      height: Math.min(MAX_TEXTURE_EDGE, store.height),
    }
  }

  const canvas = document.createElement('canvas')
  const born = cut(null)
  canvas.width = born.width
  canvas.height = born.height

  let hasPixels = false
  let currentPaint: DomPaintReceipt | null = null
  let reads = 0
  let readAt: number | null = null
  const paintSubscribers = new Set<(receipt: DomPaintReceipt) => void>()
  const stats: PaintStats = { label, paints: 0, errors: 0, scale, engine }
  registry.add(stats)

  let settle: ReturnType<typeof setTimeout> | undefined

  // The only place the backing store is allowed to move. Everything else —
  // a layout resize or density change — asks for a paint here. Layout resizes
  // use the density band; a new requested density supplies an exact store (#44).
  // Motion is approximate and rest is exact: SETTLE_MS after the last move the
  // store is cut exact and a 'rest' paint asked for, so an engine that skipped
  // a paint while moving delivers one (#15).
  //
  // Writing `canvas.width` CLEARS the store, and the engine's refill lands
  // after the frame that asked. So a re-cut hands the old raster forward,
  // stretched onto the new store: one frame of slightly wrong sharpness
  // instead of one frame of nothing. The copy goes through a scratch canvas
  // because the resize destroys the pixels being copied.
  const recut = (exact: boolean, reason: PaintReason) => {
    clearTimeout(settle)
    if (reason !== 'rest') settle = setTimeout(recut, SETTLE_MS, true, 'rest')
    const next = cut(exact ? null : { width: canvas.width, height: canvas.height })
    if (next.width !== canvas.width || next.height !== canvas.height) {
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
      canvas.width = next.width
      canvas.height = next.height
      if (keep && ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.drawImage(keep, 0, 0, keep.width, keep.height, 0, 0, next.width, next.height)
      }
    }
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
    size: () => [width, height] as const,
    hostSize: () => {
      const exact = cut(null)
      return [exact.width / scaleX, exact.height / scaleY] as const
    },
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
    // Note `width = w` / `height = h`: the parameters are the closed-over
    // source of truth that setScale multiplies, so a resize that fails to
    // move them is silently undone by the very next LOD tier swap (measured
    // — the canvas snapped back to its birth size while its CSS box stayed
    // put, and the two stayed diverged for good).
    setSize: (w, h) => {
      const nw = Math.max(1, w)
      const nh = Math.max(1, h)
      if (nw === width && nh === height) return false
      width = nw
      height = nh
      grant()
      recut(false, 'box')
      return true
    },
    // Exact, not the band: a phase moves only when the box moved on the page,
    // and a store held from the old phase would put the content a texel off.
    setPhase: (x, y) => {
      if (x === phaseX && y === phaseY) return false
      phaseX = x
      phaseY = y
      recut(true, 'box')
      return true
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
      registry.delete(stats)
    },
  }
}
