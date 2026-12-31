// The DOM texture source contract — what every capture engine hands the
// binding, and the error for a platform no engine can serve.
//
// The law: nothing above this contract asks which engine produced a source.
// A difference the binding has to act on is a named capability of the source,
// such as `drawTrailsPaint` or `drawsBrowserPaint`, never a test of its
// engine (decisions.md #60).
//
// The fault: the /gpu lifting copy chose whether to draw the selection by
// testing `source.host === source.canvas`, which holds only for
// HTML-in-canvas, so the binding asked which engine ran (review G6,
// 2026-12-11).
//
// Ownership: `domTextureSource.ts` re-exports this contract and builds the
// shared source body on it; each engine fills it in.

import type { PaintPlacement } from './rasterCarry'
import type { DomPaintReceipt } from './domPaintReceipt'

export type { DomPaintReceipt } from './domPaintReceipt'

/**
 * Pixels a source changes on its finished capture, with no new paint: a text
 * caret that moves or blinks. The paint, its count and its receipt stay as
 * they are, so a handoff's evidence does not move with a caret.
 */
export interface SourceRetouches {
  /** Moves with every change. An uploader compares it as it does `paintCount()`. */
  readonly count: () => number
  /** Called when a change needs a frame to show it. */
  readonly subscribe: (listener: () => void) => () => void
  /**
   * A renderer drew the canvas's present pixels, on `view` where it knows its
   * own canvas. The caret's next blink waits for this, so content nothing
   * draws runs no timer.
   */
  readonly shown: (view?: Element) => void
  /**
   * Draw the caret of `root`, a live node on the page, where the copy of it
   * inside `element` stands. Returns the release.
   */
  readonly follow: (root: HTMLElement) => () => void
}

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
  /** While pending, keep the live root on the page. The host may still show an older copy. */
  prepareHostPaint?(root: HTMLElement): Promise<void> | null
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
  /** Absent from an engine whose every pixel arrives with a paint. */
  readonly retouches?: SourceRetouches
  /**
   * True when `canvas` shows the browser's own paint of the parked subtree,
   * so paint the DOM does not hold, such as `::selection` or a CSS Custom
   * Highlight, appears in it. HTML-in-canvas answers true. A rasterizing
   * engine redraws the subtree from the DOM and answers false. It shows no
   * Custom Highlight, and draws the selection itself (decisions.md #91).
   */
  readonly drawsBrowserPaint: boolean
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
   * Run `swap`, which puts the live content in place of its copy, or a copy
   * in place of the content. It returns true when what it put there looks the
   * same, and then a source that is not `live` takes no capture for it. A
   * change made before the call counts as it always does.
   *
   * Returns whether the last picture read, or the one already asked for, still
   * shows the content. A source that cannot tell returns false.
   */
  swapContent: (swap: () => boolean) => boolean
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
  /** Where the store holds the paint (#15). */
  paintPlacement: () => PaintPlacement
  /**
   * The CSS box (width, height) the subtree was laid out at when the last
   * COMPLETED paint replayed it — `[0, 0]` before the first paint or while
   * waiting for a new one after context loss.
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
  /** The last successful paint receipt, or null until a paint succeeds on the current context. */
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
   * covers (`DomPaintReceipt.boxStore`). Returns false when the pad did not
   * move.
   */
  setPad: (outset: number) => boolean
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
