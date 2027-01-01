// HTML-in-canvas — the browser capture engine. Chrome 157 shipped the API.
// https://developer.chrome.com/blog/html-in-canvas
//
// The parked canvas holds the live subtree. The native pointer route relies
// on the browser transforming the hit region with the canvas (platform.md
// #18, #21). A paint callback can precede the GPU-visible pixels, so the
// engine reports drawTrailsPaint (decisions.md #60).
//
// This module owns feature detection and drawing. The shared source owns
// canvas sizing and the paint ledger. captureEngine.ts selects the engine.

import {
  adoptContent,
  captureContext,
  captureMemoryChosen,
  createCaptureCanvas,
  listenForRepaintSignals,
  type CaptureCanvas,
  type DomTextureSource,
  type DomTextureSourceOptions,
} from './domTextureSource'
import { openFaces, parkTurned } from './parkAway'
import { sharedSourceMembers } from './sharedSourceMembers'
import { createInputWindow } from './inputWindow'
import { selectedIn } from './sourceSelection'
import { lazyModule } from '../loading/lazyModule'
import { TEXT_MODULE_WAIT_MS } from './capturePacing'
import type { CaptureEngine } from './captureEngine'

const selectionColors = lazyModule(
  () => import('./selectionColors'),
  'the selection colors could not load, so the highlight may differ in the scene.',
)

export interface HtmlInCanvasSupport {
  drawElementImage: boolean
  texElementSubImage2D: boolean
}

/**
 * Reports browser APIs independently, including when there is no DOM.
 * Use supportsCapture() to include a capture engine installed by the app.
 */
export function detectHtmlInCanvas(): HtmlInCanvasSupport {
  // Two questions, not one. `in` asks whether the name is DECLARED, which
  // is what keeps Node (no DOM globals at all) from throwing a
  // ReferenceError. Reading the value then asks whether anything is
  // actually there — a runner that stubs the global to `undefined` answers
  // yes to the first and no to the second, and the contract says that must
  // read as absence rather than blow up on `.prototype`.
  const context2d = 'CanvasRenderingContext2D' in globalThis ? CanvasRenderingContext2D : undefined
  const gl2 = 'WebGL2RenderingContext' in globalThis ? WebGL2RenderingContext : undefined
  return {
    drawElementImage: context2d !== undefined && 'drawElementImage' in context2d.prototype,
    texElementSubImage2D: gl2 !== undefined && 'texElementSubImage2D' in gl2.prototype,
  }
}

interface HtmlCaptureCanvas extends HTMLCanvasElement {
  layoutSubtree: boolean
  onpaint: (() => void) | null
  requestPaint: () => void
  /** Absent in Chrome 153; platform.md #33. */
  updateElementGeometry?: (element: Element) => void
}

interface HtmlCaptureContext extends CanvasRenderingContext2D {
  drawElementImage: (el: Element, x: number, y: number) => void
}

/**
 * Mounts `content` as a live DOM subtree inside a hidden layout-canvas and
 * rasterizes it on every repaint() via drawElementImage.
 *
 * Reached through `createDomTextureSource`, which checks availability and
 * refuses before anything is built (decisions.md #12).
 */
function createHtmlInCanvasSource(
  content: string | HTMLElement,
  width: number,
  height: number,
  options: DomTextureSourceOptions = {},
): DomTextureSource {
  // Resolve the subtree BEFORE building anything, for the same reason the
  // capability gate is ordered first: a refused source must own no DOM.
  // Parsing markup only touches a detached host div, and adoption only reads
  // `parentNode`, so nothing here is visible to the page if this throws.
  const element = adoptContent(content)

  let disposed = false
  let live = options.live === true
  // The compositor decides WHEN to paint; `live` decides whether this engine
  // takes the paint it is handed. `owed` is how the two meet: everything that
  // must be captured whatever `live` says sets it before asking, and the paint
  // that follows spends it.
  let owed = true
  // A bitmap the user is looking at is never allowed to be stale, so a painted
  // host outranks `live` — page-owned preparation shows this bitmap through
  // the native input rig (decisions.md #63, #64).
  let hostPainted = false
  // Has a paint been declined since the last one taken? Only then is the
  // bitmap behind the live DOM, and only then is showing the host worth a
  // refresh. Without this, a source that never declines anything still buys a
  // paint every time it is shown.
  let missed = false
  const input = createInputWindow(() => performance.now())
  let colors: typeof import('./selectionColors') | null = null
  let waited = false
  let waiting: Promise<void> | null = null
  const prepareColors = () => {
    colors = selectionColors(requestPaint)
    if (!colors && !waited && !selectionColors.failed()) {
      waited = true
      const limit = new Promise<void>(resolve => setTimeout(resolve, TEXT_MODULE_WAIT_MS))
      waiting = Promise.race([selectionColors.settled(), limit]).then(() => {
        waiting = null
        requestPaint()
      })
    }
    return waiting
  }
  const requestPaint = () => {
    if (disposed) return
    owed = true
    const start = selectedIn(element)?.[0]
    if (start && !colors) prepareColors()
    colors?.syncCanvasSelection(body.frame, canvas, start instanceof Node ? start : null)
    canvas.requestPaint()
  }
  // Must stay in-document AND on-screen to get paint records — off-screen
  // (left:-10000px) canvases are skipped by the compositor and never paint.
  // Parking it behind the page (z-index:-1) keeps it painted but unseen, and
  // `visibility: hidden` keeps it from drawing over the page while the
  // capture stays fully alive (platform.md #20).
  // CSS size is pinned to the layout size so backing-store changes
  // (setScale) never relayout the subtree — focus/caret/selection survive.
  const listeners = new AbortController()
  const body: CaptureCanvas = createCaptureCanvas(element, width, height, {
    ...options,
    signal: listeners.signal,
    engine: 'html-in-canvas',
    requestPaint,
    hidden: 'visibility:hidden',
  })
  // SAFETY: captureEngine checks drawElementImage before creating this source.
  // Chrome supplies the paint callbacks with that API.
  const canvas = body.canvas as HtmlCaptureCanvas
  parkTurned(canvas)
  let shutPainted: (() => void) | null = null
  // Chrome 156 renamed the opt-in to `content="drawable"`; 155 and earlier
  // know only `layoutSubtree`. Setting both handles older builds, and
  // whichever name a build lacks is inert there (platform.md #32).
  canvas.setAttribute('content', 'drawable')
  canvas.layoutSubtree = true
  // Current Chrome requires drawable on the capture root, which is the
  // frame. Marked descendants paint independently and would be excluded
  // from this capture, so the element's own mark waits out the capture
  // (platform.md #32).
  body.frame.setAttribute('drawable', '')
  const authoredDrawable = element.getAttribute('drawable')
  element.removeAttribute('drawable')

  // Taken at the first paint, once capture storage is chosen, because a
  // context's storage is fixed when it is created (domTextureSource.ts).
  let ctx: HtmlCaptureContext | null = null

  canvas.onpaint = () => {
    if (disposed || (waiting && !hostPainted)) return
    // The one place this engine spends a paint. Declining leaves the canvas
    // holding the bitmap it already had, so nothing is re-uploaded and the
    // picture stays as it was — which is what `live: false` means on every
    // engine (decisions.md #64).
    if (!(live || owed || hostPainted || input.isOpen())) {
      missed = true
      return
    }
    const chosen = captureMemoryChosen()
    if (chosen) {
      missed = true
      void chosen.then(requestPaint)
      return
    }
    const requested = owed
    owed = false
    missed = false
    let completedRead = 0
    try {
      // SAFETY: the availability check tests drawElementImage on the 2D context prototype.
      ctx ??= captureContext(canvas) as HtmlCaptureContext

      // The replay is auto-scaled by the canvas's backing/CSS ratio, and any
      // CTM multiplies ON TOP of that (measured with position-marker dots:
      // effective = ratio × CTM at every k — platform.md #8). The ratio IS
      // the raster density, so the CTM must stay identity here or the scale
      // applies twice (k² — the crop-to-top-left bug). Identity is still
      // asserted per paint because a resize resets context state.
      //
      // This is also why the store may sit at a size the box did not ask for
      // (`storeForBox`): the element is replayed to FILL whatever store it
      // finds, so a store held across a resize simply rasters the new layout
      // at a slightly different density. The box is exact; the texels float.
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      completedRead = body.beginRead()
      ctx.drawElementImage(body.frame, 0, 0)
      // Chrome 154–156 hit-test a canvas child only after this call, so
      // without it the parked copy hears no clicks (platform.md #33).
      canvas.updateElementGeometry?.(body.frame)
    } catch (cause) {
      // Keep failed demand without overwriting a request raised during the draw.
      owed ||= requested
      missed = true
      body.failPaint(cause)
      return
    }
    // Outside the platform catch so a throwing subscriber cannot mark drawn pixels failed.
    body.completePaint(body.size(), 0, completedRead)
  }

  listenForRepaintSignals(element, requestPaint, listeners.signal)
  const stopHearingElement = input.hear(element)

  requestPaint()

  return {
    ...sharedSourceMembers(body),
    host: canvas,
    drawTrailsPaint: true,
    drawsBrowserPaint: true,
    prepareHostPaint: root => !colors && selectedIn(root) ? prepareColors() : null,
    setHostPainted: (painted) => {
      hostPainted = painted
      // Refresh before it is looked at, not after: a host that begins riding on
      // a bitmap taken before the last quiet spell would stand that spell's
      // content over the page copy it is covering. Only if a spell happened.
      if (painted && missed) requestPaint()
      canvas.style.visibility = painted ? 'visible' : 'hidden'
      shutPainted?.()
      shutPainted = painted ? openFaces(canvas) : null
    },
    repaint: requestPaint,
    setLive: (next) => {
      if (next === live) return
      live = next
      // The picture stopped following at some point; make it current from the
      // moment the flag is, rather than at the next change.
      if (live) requestPaint()
    },
    hearInput: input.hear,
    dispose: () => {
      if (disposed) return
      disposed = true
      canvas.onpaint = null
      listeners.abort()
      stopHearingElement()
      canvas.remove()
      // Release the subtree. The hold was for the source's lifetime, and
      // adoption required the node to arrive unparented — so it leaves that
      // way, making adopt/dispose exactly invertible. Two things depend on
      // it: a React remount (StrictMode mounts, cleans up, mounts again)
      // re-adopts the same node and would otherwise be refused for being
      // parented to the canvas that just died; and a consumer holding a node
      // would hold its dead canvas through the parent pointer, leaking one
      // parked canvas per disposed source.
      element.remove()
      if (authoredDrawable !== null) element.setAttribute('drawable', authoredDrawable)
      body.dispose()
    },
  }
}

/**
 * The default engine reads browser paint through HTML-in-canvas.
 *
 * `native: true` says the two things the pointer route needs: the host
 * hit-tests its children through its own transform and clips them to its
 * own box, and it paints nothing of its own (platform.md #18, #21). No
 * other engine may claim that without its own measurement.
 */
export const htmlInCanvasEngine: CaptureEngine = {
  name: 'html-in-canvas',
  native: true,
  honorsSurfaceLive: true,
  available: () => detectHtmlInCanvas().drawElementImage,
  createSource: createHtmlInCanvasSource,
  refusal:
    'munari: HTML-in-canvas (CanvasDrawElement) is missing drawElementImage. ' +
    'Use Chrome 157 or later, or install @zumer/snapdom and call enableSnapdomCapture() ' +
    'from @petepetrash/munari/snapdom before mounting a Surface. ' +
    'Use supportsCapture() to check the installed engine.',
}
