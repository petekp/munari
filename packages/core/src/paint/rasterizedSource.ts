// The rasterized source — a capture engine for browsers with no
// HTML-in-canvas: park the subtree in a plain container, ask a rasterizer
// for an image of it, and draw that into the source's canvas.
//
// The law both engines keep: a source requests no paint without a change
// signal, and every completed paint advances `paintCount()`. The idle-zero
// gate reads exactly that. What differs is the cost of a change and which
// changes signal — the compositor fires by itself for anything that enters
// a paint record, while this source has to be told, by an observer that
// sees mutations and by input events that change paint without mutating
// anything (`:focus`, `:hover`, a scroll, a running transition).
//
// What it is NOT told about, unless the consumer says the content is
// `live`, is a change the content made on its own. A capture here costs
// tens of milliseconds and a subtree that animates itself asks for one
// every frame, so its picture is left as it was. What is always followed:
// the user's input on the content and the mutations that answer it, a
// layout resize, a webfont or image landing, a transition or animation
// reaching its ends, and an explicit `repaint()`.
//
// The fault this shape answers, measured across the 2026-09 spikes: a
// whole-panel raster costs tens of milliseconds, so two can be running at
// once and they can land out of order. A source that published every answer
// showed the panel jumping backwards mid-drag. One capture running, a
// coalesced request behind it, and a receipt that names the box it actually
// holds is what makes a late answer merely late rather than wrong — the
// consumer compares `paintedSize()` to `size()` and knows.
//
// The second fault, and the reason the loop has a pace: coalescing bounds
// how many captures are OWED, not how often they run. Measured 2026-09-11 in
// a WebKit build with no HTML-in-canvas, on a four-window scene where two
// subtrees mutate on every animation frame — every saving went into another
// capture instead of into the frame rate, and the scene rendered in the gaps
// between whole-panel rasters: 51.4 fps through a hand drag, 40% of frames
// over 20 ms, p99 44 ms. `CAPTURE_GAP_MS` of quiet after each capture is
// 60.1 fps, 15% over 20 ms, p99 31 ms, at a third of the captures. The pace
// is what a `live` source pays; a source that is not live pays nothing for
// motion it does not follow.
//
// Zero dependencies, including on the rasterizer and the clock: both arrive
// as functions, so this file runs under vitest against a fake rasterizer and
// a hand-cranked clock, and the beta library that implements the rasterizer
// for real sits at the package edge, behind its own published entry.
//
// A rasterizer draws no text caret, so this source draws one on the finished
// raster (sourceCaret.ts).
//
// Ownership: this module owns change detection, coalescing, pacing, and the
// parked container. `domTextureSource.ts` owns the canvas and the ledger. The
// rasterizer owns pixels and nothing else.

import { createInputWindow } from './inputWindow'
import { hasRunningMotion, motionSettling } from './motionHold'
import { parkAway } from './parkAway'
import { HOVER_ATTR } from '../pointer/twins'
import { systemClock, type CaptureClock } from './captureClock'
import { drawRaster } from './rasterDraw'
import { captureWritesFilter, openCaptureWrites } from './captureWrites'
import { controlsUnchangedSince, withoutRestoredWrites } from './restoredWrites'
import type { ElementRasterizer } from './rasterizer'
import { createSourceCaret } from './sourceCaret'
import { createSourceSelection } from './sourceSelection'
import {
  adoptContent,
  captureMemoryChosen,
  createCaptureCanvas,
  listenForRepaintSignals,
  type CaptureCanvas,
  type DomTextureSource,
  type DomTextureSourceOptions,
  type PaintReason,
} from './domTextureSource'
import { CAPTURE_GAP_MS, HOVER_SETTLE_MS, LIVE_PERIOD_MS, selectionDueAt } from './capturePacing'

export type { CaptureClock } from './captureClock'

/**
 * Build a source that rasterizes its parked subtree through `rasterize`.
 *
 * The host is a plain container parked off the viewport, sized to the CSS
 * box, holding the live DOM. It is `opacity: 0` rather than
 * `visibility: hidden` because the subtree is the thing being parked: a
 * hidden container hides its children, and hidden children are neither
 * painted (which is wanted) nor hit-testable (which is not). Opacity keeps
 * layout, hit testing and the browser's own `:hover`/`:focus` painting
 * intact, and costs no capture because the rasterizer reads the element's
 * own computed styles rather than what the compositor put on screen.
 */
export function createRasterizedSource(
  rasterize: ElementRasterizer,
  engine: string,
  content: string | HTMLElement,
  width: number,
  height: number,
  options: DomTextureSourceOptions = {},
  clock: CaptureClock = systemClock,
): DomTextureSource {
  // Before anything is built, for the reason in `adoptContent`: a refused
  // source owns no DOM (decisions.md #12, #13).
  const element = adoptContent(content)

  let disposed = false
  // One capture running, one owed behind it. A third would be a queue, and a
  // queue of stale pictures is exactly what the receipt is here to make
  // unnecessary.
  let capturing = false
  let owed = false
  // Stopping live motion must preserve an input or explicit repaint request.
  let motionOwed = false
  // The owed capture was asked for by someone waiting on it, so it skips the
  // gap and the live period. Still one capture at a time: it starts the
  // moment a running one finishes, never beside it.
  let immediate = false
  // Owed for a changed selection, at its own pace (capturePacing.ts).
  let selectionOwed = false
  let scheduled = false
  // Change signals since the running capture started. A signal that lands
  // while a capture is WAITING out the gap is not one of these: the raster
  // reads the DOM after the wait, so that change is in the pixels. Reported
  // on the receipt so a consumer can see how stale the picture was on arrival.
  let changesDuringPaint = 0
  // The store the last completed raster was actually made for. `rest` asks
  // for a sharp capture; this is how it knows one is already there.
  let rasteredStore: readonly [number, number] = [0, 0]
  // The root's ink outset the body last padded for (`setPad`).
  let outset = 0
  // Non-null exactly while a capture is owed and waiting out the gap.
  let cancelWait: (() => void) | null = null
  let waitsUntil = -Infinity
  let lastFinishedAt = -Infinity
  let lastStartedAt = -Infinity
  let live = options.live === true
  const input = createInputWindow(() => clock.now())
  // The hover chain the last raster read, and the wait a hover change arms.
  let rasteredHover: readonly Element[] = []
  let cancelHoverWait: (() => void) | null = null

  const host = document.createElement('div')
  const caret = createSourceCaret(element, clock, () => body)
  const body: CaptureCanvas = createCaptureCanvas(element, width, height, {
    ...options,
    engine,
    requestPaint: onPaintRequested,
    host,
    hidden: 'opacity:0',
    liftOverlay: (reason) => caret.drawn()?.lift(reason) ?? (() => {}),
  })
  parkAway(host)
  const canvas = body.canvas

  /**
   * The one door to a capture, and the reason there is only one.
   *
   * A subtree that mutates every animation frame rings both doors — the
   * microtask a change signal schedules, and the re-entry a finished capture
   * makes for a change that landed under it — so pacing either one alone
   * moves nothing. An earlier attempt paced only the re-entry.
   */
  const start = () => {
    if (disposed || capturing) return
    const changeOwed = owed || motionOwed
    if (!changeOwed && !selectionOwed) return
    const now = clock.now()
    const changeDueAt = Math.max(lastFinishedAt + CAPTURE_GAP_MS, live ? lastStartedAt + LIVE_PERIOD_MS : -Infinity)
    const dueAt = Math.min(
      immediate ? now : Infinity,
      changeOwed ? changeDueAt : Infinity,
      selectionOwed ? selectionDueAt(lastStartedAt, lastFinishedAt) : Infinity,
    )
    if (cancelWait) {
      if (dueAt >= waitsUntil) return
      cancelWait()
      cancelWait = null
    }
    if (dueAt <= now) {
      void run()
      return
    }
    waitsUntil = dueAt
    // Assigned before the call and cleared by the callback, in that order,
    // because a `wait` that runs its callback INLINE would otherwise clear
    // the field first and then have the stale cancel written over the top —
    // leaving `cancelWait` non-null forever and every later request refused.
    let waiting = true
    const cancel = clock.wait(() => {
      waiting = false
      cancelWait = null
      if (!disposed && !capturing && (owed || selectionOwed || (live && motionOwed))) void run()
    }, dueAt - now)
    if (waiting) cancelWait = cancel
  }

  const run = async () => {
    capturing = true
    // A pose read while a pause or play is pending is not the one the page
    // shows next. Read before a hold's pause landed, the snapDOM lift in Genie
    // at DPR 2 differed by 10,816 px against 8,609 (decisions.md #66).
    const settling = beforeReading()
    if (settling) await settling
    if (disposed) {
      capturing = false
      return
    }
    owed = false
    motionOwed = false
    const askedImmediate = immediate
    immediate = false
    selectionOwed = false
    changesDuringPaint = 0
    lastStartedAt = clock.now()
    const read = body.beginRead()
    caret.load()
    caret.drawn()?.read()
    // Read the box HERE. It is the box this raster holds, however far it has
    // moved by the time the answer lands, and the receipt has to say so.
    const box = body.size()
    rasteredHover = hoverChain()
    // The pitch a native replay of this store would land at, read off the
    // store as cut now: the density ASKED for and the density the store
    // carries differ while the band holds a store forward, and the pixels
    // follow the store.
    const askedFor = [canvas.width, canvas.height] as const
    const [scaleX, scaleY] = body.freshPlacement().pitch
    const [padX, padY] = body.pad()
    const outsetAsked = outset
    let pixelsRetained = true
    const endCaptureWrites = openCaptureWrites(body.frame)
    let drawn: ReturnType<typeof drawRaster> | undefined
    try {
      const selection = sourceSelection.read()
      const image = await rasterize(body.frame, scaleX, scaleY, { selection })
      endCaptureWrites()
      // The store's storage is fixed by its first draw (domTextureSource.ts).
      await captureMemoryChosen()
      await caret.loaded()
      if (disposed) return
      // A pad set while the raster was made leaves a raster cut for the old
      // pad. Measured 2026-12-06, Chrome, dpr 1: the first padded capture drew
      // the card at the store origin, 24,722 px off the page for three frames.
      // The pad's re-cut asked for its replacement.
      if (outset !== outsetAsked) {
        immediate ||= askedImmediate
        return
      }
      pixelsRetained = false
      caret.drawn()?.forget()
      drawn = drawRaster(body, image, { origin: [padX * scaleX, padY * scaleY], pitch: [scaleX, scaleY] })
      caret.drawn()?.land(drawn)
      rasteredStore = askedFor[0] === canvas.width && askedFor[1] === canvas.height ? askedFor : [0, 0]
    } catch (cause) {
      if (!disposed) body.failPaint(cause, pixelsRetained)
    } finally {
      endCaptureWrites()
      if (drawn && !disposed) body.completePaint(box, changesDuringPaint, read, drawn)
      capturing = false
      lastFinishedAt = clock.now()
      // Follow up any change that landed during the capture via `start()` so it obeys pacing.
      if (!disposed) {
        motionOwed = live && hasRunningMotion(element)
        if (owed || motionOwed || selectionOwed) start()
      }
    }
  }

  /**
   * A ladder step does not rasterize; it re-reports the carried pixels.
   *
   * A raster costs tens of milliseconds of main thread here, and the LOD
   * ladder moves a Surface's supply every frame it moves — so rasterizing
   * on `lod` puts a whole-panel capture inside the render loop sixty times
   * a second, and the texture visibly freezes and jumps on a card being
   * dragged (platform.md #27).
   *
   * Skipping it loses nothing, because `recut` already carried the old
   * raster into the new store and both hold the SAME element box — the
   * difference is the density change and nothing else, which is exactly the
   * error `storeForBox`'s band exists to spend. What the receipt must still
   * say is that the pixels now live in a bigger or smaller store, or a
   * consumer that checks the store against the box it was painted for reads
   * a mismatch that is not there and stops drawing the Surface for as long
   * as the box keeps moving.
   *
   * The other three rasterize. `box` relaid the subtree out, so the carried
   * pixels are the old layout. `density` is a
   * caller naming the density it wants to arrive at. `rest` repays the band,
   * skipped only when the store still holds an unresampled 1:1 raster.
   *
   * Motion is approximate, rest is exact.
   */
  function onPaintRequested(reason: PaintReason) {
    if (disposed) return
    if (reason === 'box' || reason === 'density') {
      request()
      return
    }
    if (reason === 'rest') {
      if (rasteredStore[0] !== canvas.width || rasteredStore[1] !== canvas.height) request()
      return
    }
    if (rasteredStore[0] !== canvas.width || rasteredStore[1] !== canvas.height) rasteredStore = [0, 0]
    const held = body.currentPaint()
    if (!held || !body.painted()) return
    if (held.storeSize[0] === canvas.width && held.storeSize[1] === canvas.height) return
    body.completePaint(held.paintedSize, 0)
  }

  // Deferred to a microtask, never started on the signal itself. One React
  // commit writes the host's size, mutates the subtree and fires events in a
  // single task; a capture kicked off by the first of those rasterizes a
  // half-applied frame, and the rest of the commit then has to be captured
  // again. A microtask runs after the task's synchronous writes and before
  // the browser lays out, so the raster reads the finished state. The
  // `scheduled` latch only keeps one microtask per burst rather than twenty;
  // the capture count is the same either way.
  function request() {
    if (disposed) return
    owed = true
    schedule()
  }
  function schedule() {
    if (capturing) changesDuringPaint++
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      start()
    })
  }

  /** Every element under the pointer's hover chain, in document order. */
  const hoverChain = (): readonly Element[] => {
    const under = Array.from(element.querySelectorAll(`[${HOVER_ATTR}]`))
    return element.hasAttribute(HOVER_ATTR) ? [element, ...under] : under
  }
  const sameChain = (a: readonly Element[], b: readonly Element[]) =>
    a.length === b.length && a.every((el, i) => el === b[i])
  // Re-armed on every hover change, so only the state the pointer settles
  // on is captured; a crossing whose chain is back where the last raster
  // saw it captures nothing.
  const hoverChanged = () => {
    if (disposed) return
    cancelHoverWait?.()
    cancelHoverWait = clock.wait(() => {
      cancelHoverWait = null
      if (!sameChain(hoverChain(), rasteredHover)) request()
    }, HOVER_SETTLE_MS)
  }
  const isHoverSwap = (record: MutationRecord) =>
    record.type === 'attributes' && record.attributeName === HOVER_ATTR

  // A mutation is followed when the content is live, or when the user just
  // acted on it and this is the answer. Anything else is the content moving
  // on its own, which this engine leaves as it was. The hover twin moving
  // is the hover path's business, whichever route stamped it.
  const followsChanges = () => live || input.isOpen()
  const withoutCaptureWrites = captureWritesFilter(request)
  let controlsUnchanged = controlsUnchangedSince(element)
  const observer = new MutationObserver((all) => {
    const records = withoutRestoredWrites(withoutCaptureWrites(all, followsChanges()), controlsUnchanged)
    controlsUnchanged = controlsUnchangedSince(element)
    if (records.length === 0) return
    if (records.every(isHoverSwap)) {
      hoverChanged()
      return
    }
    if (followsChanges()) request()
  })
  observer.observe(element, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeOldValue: true,
    characterData: true,
    characterDataOldValue: true,
  })
  const listeners = new AbortController()
  listenForRepaintSignals(element, (event) => {
    const isFollowed = event.type === 'selectionchange' && (rasterize.loadSelection || caret.drawn()?.onlyMoved())
    if (!isFollowed) request()
  }, listeners.signal)
  for (const event of ['pointerover', 'pointerout'] as const) {
    element.addEventListener(event, hoverChanged, { capture: true, signal: listeners.signal })
  }
  const stopHearingElement = input.hear(element)
  const sourceSelection = createSourceSelection(element, {
    roots: caret.roots,
    clock,
    loadDrawing: rasterize.loadSelection,
    changed: () => {
      selectionOwed = true
      schedule()
    },
  })
  const beforeReading = () => {
    const waits = [motionSettling(element), sourceSelection.loaded()].filter((wait) => wait !== null)
    return waits.length > 0 ? Promise.all(waits) : null
  }

  request()

  return {
    sourceId: body.sourceId,
    canvas,
    host,
    element,
    // `run` draws the finished image and counts the paint in one task.
    drawTrailsPaint: false,
    drawsBrowserPaint: false,
    retouches: caret.retouches,
    setHostPainted: (painted) => {
      host.style.opacity = painted ? '1' : '0'
    },
    // The escape hatch for a change no observer can see — a CSSOM edit, a
    // canvas redraw, a video frame, a theme flip written to a stylesheet
    // rather than to an element. Coalesces with the running capture and
    // never queues more than one.
    repaint: (options) => {
      if (options?.immediate) immediate = true
      request()
    },
    setLive: (next) => {
      if (next === live) return
      live = next
      // The picture stopped following at some point; make it current from
      // the moment the flag is, rather than at the next change.
      if (live) request()
      else {
        motionOwed = false
        if (!owed) {
          cancelWait?.()
          cancelWait = null
        }
      }
    },
    hearInput: (root) => {
      const stopHearing = input.hear(root)
      const stopFollowing = caret.retouches.follow(root)
      return () => {
        stopHearing()
        stopFollowing()
      }
    },
    scale: body.scale,
    rasterScale: body.rasterScale,
    size: body.size,
    paintedSize: body.paintedSize,
    currentPaint: body.currentPaint,
    nextRead: body.nextRead,
    subscribePaint: body.subscribePaint,
    subscribeRecut: body.subscribeRecut,
    boxStore: body.boxStore,
    paintPlacement: body.paintPlacement,
    setScale: body.setScale,
    setRasterScale: body.setRasterScale,
    setSize: body.setSize,
    setPad: (next) => {
      outset = next
      return body.setPad(next)
    },
    resettle: body.resettle,
    painted: body.painted,
    paintCount: body.paintCount,
    dispose: () => {
      if (disposed) return
      disposed = true
      cancelWait?.()
      cancelWait = null
      cancelHoverWait?.()
      cancelHoverWait = null
      observer.disconnect()
      listeners.abort()
      stopHearingElement()
      caret.dispose()
      sourceSelection.dispose()
      host.remove()
      // Release the subtree unparented, exactly as it arrived — the same
      // adopt/dispose invertibility the native engine keeps (decisions.md #13).
      element.remove()
      body.dispose()
    },
  }
}