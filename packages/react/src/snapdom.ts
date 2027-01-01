// @petepetrash/munari/snapdom — the capture engine for browsers with no
// HTML-in-canvas.
//
// snapDOM copies the subtree, inlines its styles, fonts and images, and
// rasterizes the copy through an SVG image. An app can select this path
// where the browser has no HTML-in-canvas support.
//
// It is a SECOND engine, not a replacement, and neither is a superset of
// the other. Measured 2026-09-09/10, Chrome 151, dpr 2: input to texture
// 12 ms native against 37 ms here, and 16 of 288 frames over 16.7 ms during
// a three-second panel carry against 0 of 288. The native engine also hands
// the browser a host it hit-tests through a transform, so a Surface under
// this engine keeps every presenter on the pointer relay. snapDOM draws no
// text caret and no selection either. `@munari/core` draws the caret on the
// finished capture (decisions.md #140), and snapdomSelection.ts the selection
// in the copy (decisions.md #91). What this engine buys is the other three browsers.
//
// The ceiling, and the thing to weigh before choosing this engine for
// content that sits beside its own DOM: an SVG loaded as an IMAGE lays its
// HTML out at one device pixel per CSS pixel, whatever resolution it is
// rasterized to. At dpr 2 that quantizes away every half pixel the page
// resolves, so a `1.5px` border draws at `1px` and a rule sitting on a half
// pixel lands a whole one off. Only LAID-OUT lengths go: type keeps its
// fractions, and so does an SVG `stroke-width`. snapDOM 3.11.1 avoids it in
// Chrome with a CSS `zoom` inside the image, in Firefox only at a fractional
// dpr, and never in Safari (platform.md #28).
//
// `@zumer/snapdom` is an OPTIONAL peer dependency, and this entry is the
// only thing that imports it. A consumer who never imports this path never
// installs it and never pays for it.
//
// Ownership: this module owns the snapDOM call and the fallback rule.
// `@munari/core` owns the source, the ledger and the parking.

import type { createInputRegionRasterizer } from './snapdomInputRegions'
import { UnsupportedRegionCaptureError, type CaptureRegionOptions } from './snapdomRegionContract'
import { snapdom, type CaptureMeta } from '@zumer/snapdom'
import { parseSvgRoot, retainNormalizedSvg } from './snapdomInputSvg'
import { loadSvgPicture, withPictureFrame } from './snapdomPictureFrame'
import { svgAtTexels } from './snapdomSvgSize'
import { closeBitmap, drawableSvg, pendingShadowTest, separateShadowsPlugin, shadowsNeedBitmap } from './snapdomSvgShadows'
import { inlineHandlersPlugin } from './snapdomInlineHandlers'
import { refusedContentPlugin } from './snapdomRefusedContent'
import { copyPseudoRulesPlugin } from './snapdomCopyRules'
import { autoInputHeightPlugin } from './snapdomInputHeight'
import { listMarkerPlugin } from './snapdomListMarkers'
import { colorInputsPlugin } from './snapdomColorInputs'
import { fieldRulesPlugin } from './snapdomFieldRules'
import { rangeInputsPlugin } from './snapdomRangeInputs'
import { fontEmbedPlugin, warmCaptureFonts } from './snapdomFonts'
import { untransformedBox } from './primitives/surface/untransformedBox'
import {
  createRasterizedSource,
  htmlInCanvasEngine,
  lazyModule,
  roundDevicePx,
  setCaptureEngine,
  type CaptureEngine,
  type ElementRasterizer,
} from '@munari/core'

export interface SnapdomCaptureOptions {
  /**
   * Use snapDOM even where HTML-in-canvas is available, to compare the two in
   * one browser. Off by default.
   */
  always?: boolean
  /**
   * A selector for `<input type="text">` fields where typing captures only the
   * field's own box. Call the function from `useSurfaceRefresh()` after a paint
   * change the browser does not signal.
   */
  isolatedTextInputs?: string
}

/**
 * Say a degradation out loud, once per kind.
 *
 * snapDOM reports what it could not reproduce on `result.warnings` and
 * throws nothing, so a capture that quietly lost a webfont, clamped a
 * raster or failed a backdrop filter looks exactly like a good one. A
 * Surface captures many times a second, so this says each kind once for
 * the life of the page and then stops.
 */
const announced = new Set<string>()
function announce(code: string, message: string): void {
  if (announced.has(code)) return
  announced.add(code)
  console.warn(`[munari] snapDOM capture degraded (${code}): ${message}`)
}

// Module constants so the same identities reach snapDOM on every call: a
// fresh options object per capture changes the signature its repeat-capture
// memo is keyed on.
const fontPlugin = fontEmbedPlugin((href) => {
  announce(
    'munari-font-sheet-unreadable',
    `the stylesheet ${href} could not be read, so the fonts it declares are ` +
      'missing from captures and text set in them draws in a fallback face. ' +
      'Serve it with an Access-Control-Allow-Origin header to have them drawn.',
  )
})
const inputHeightPlugin = autoInputHeightPlugin(announce)
const capturePlugins = [rangeInputsPlugin, refusedContentPlugin, inlineHandlersPlugin, copyPseudoRulesPlugin, fontPlugin, fieldRulesPlugin, inputHeightPlugin, colorInputsPlugin, listMarkerPlugin, separateShadowsPlugin]

let selectionPlugin: typeof import('./snapdomSelection').selectionPlugin | null = null

// The input-region rasterizer returns a canvas it keeps, so only a bitmap made
// here is closed.
const sourceRasterizer = (run: ElementRasterizer): ElementRasterizer => Object.assign(async (...args: Parameters<ElementRasterizer>) => {
  const shadowTest = pendingShadowTest()
  if (shadowTest) await shadowTest
  const image = await run(...args)
  return image instanceof HTMLImageElement ? drawableSvg(image) : image
}, {
  loadSelection: async () => { selectionPlugin = (await import('./snapdomSelection')).selectionPlugin },
  release: closeBitmap,
  // snapDOM leaves an empty box of the same size (`excludeMode: 'hide'`, its default).
  leavesOut: (element) => element.closest('[data-capture="exclude"]') !== null,
} satisfies Partial<ElementRasterizer>)

const inputRegionCode = lazyModule(() => import('./snapdomInputRegions'), 'the text field code could not load, so typing in a Surface captures the whole Surface.')

const regionSvgElements = (svg: SVGSVGElement) => {
  const foreignObjects = svg.querySelectorAll('foreignObject')
  const foreign = foreignObjects[0]
  if (foreignObjects.length !== 1 || !(foreign instanceof SVGForeignObjectElement)) return null
  const wrappers = Array.from(foreign.children).filter((child) =>
    child.namespaceURI === 'http://www.w3.org/1999/xhtml' && child.localName === 'div')
  const wrapper = wrappers[0]
  if (wrappers.length !== 1 || !(wrapper instanceof HTMLElement)) return null
  let parent: Element | null = foreign.parentElement
  while (parent && parent !== svg) {
    if (parent.namespaceURI !== 'http://www.w3.org/2000/svg' || parent.localName !== 'g') return null
    parent = parent.parentElement
  }
  return parent === svg ? { foreign, wrapper } : null
}

const regionSvgFitsRoot = (
  svg: SVGSVGElement,
  layout: { width: number; height: number },
  clip: NonNullable<CaptureMeta['clip']>,
) => {
  const viewBox = svg.viewBox.baseVal
  return clip.x >= 0 && clip.y >= 0
    && clip.x + clip.width <= layout.width && clip.y + clip.height <= layout.height
    && viewBox.x === 0 && viewBox.y === 0 && viewBox.width === clip.width && viewBox.height === clip.height
    && Number(svg.getAttribute('width')) === clip.width && Number(svg.getAttribute('height')) === clip.height
}

const normalizeRegionLayout = (
  url: string,
  layout: { width: number; height: number },
  meta: Readonly<CaptureMeta>,
) => {
  const svg = parseSvgRoot(url)
  const elements = svg ? regionSvgElements(svg) : null
  const clip = meta?.clip
  if (!svg || !elements || !clip) throw new UnsupportedRegionCaptureError('munari: clipped SVG structure is unsupported')
  const { foreign, wrapper } = elements
  // snapDOM resets the wrapper with `zoom: initial` when the page does not
  // lay out on the device grid, and writes a number when it does.
  const hasLayoutZoom = wrapper.style.zoom !== '' && wrapper.style.zoom !== 'initial'
  const zoom = hasLayoutZoom ? Number(wrapper.style.zoom) : 1
  const width = Number.parseFloat(wrapper.style.width)
  const height = Number.parseFloat(wrapper.style.height)
  const sizes = [layout.width, layout.height, clip.width, clip.height, zoom, width, height]
  if (!sizes.every((value) => Number.isFinite(value) && value > 0)
    || !regionSvgFitsRoot(svg, layout, clip)
    || meta.contentX !== 0 || meta.contentY !== 0) {
    throw new UnsupportedRegionCaptureError('munari: clipped SVG geometry is unsupported')
  }
  if (Number(foreign.getAttribute('x')) !== -clip.x * zoom
    || Number(foreign.getAttribute('y')) !== -clip.y * zoom
    || Number(foreign.getAttribute('width')) !== width * zoom
    || Number(foreign.getAttribute('height')) !== height * zoom
    || (wrapper.style.padding !== 'initial' && wrapper.style.padding !== '0px')) {
    throw new UnsupportedRegionCaptureError('munari: clipped HTML viewport is unsupported')
  }
  // The HTML viewport keeps the layout's box, and a CSS shift crops it. A
  // smaller or moved viewport changes Chrome's edge samples (decisions.md #62),
  // and WebKit ignores a viewBox offset for positioned HTML (platform.md #59).
  foreign.setAttribute('x', '0')
  foreign.setAttribute('y', '0')
  foreign.setAttribute('width', String(layout.width * zoom))
  foreign.setAttribute('height', String(layout.height * zoom))
  wrapper.style.width = `${layout.width}px`
  wrapper.style.height = `${layout.height}px`
  wrapper.style.setProperty('transform', `translate(${-clip.x}px,${-clip.y}px)`, 'important')
  return svg
}

function hasUniformCaptureScale(meta: CaptureMeta | undefined, width: number, height: number): boolean {
  return Boolean(meta
    && Number.isFinite(meta.vbW) && meta.vbW > 0
    && Number.isFinite(meta.vbH) && meta.vbH > 0
    && width * meta.vbH === height * meta.vbW)
}

/**
 * Ask snapDOM for `element` rendered at the requested per-axis scale.
 *
 * Without a clip, the target is the element's own box times the scale, not the backing
 * store: the raster is stretched to fill whatever size it is drawn at, while
 * the store is cut for the host's box and an element smaller than its host
 * has to land small. Measured 2026-09-11: a 260px element in a 300px host
 * asked for the store's 624px came back stretched across all 624 where the
 * native engine drew it in 541.
 *
 * A clip sizes the output window; the original root still supplies its layout.
 * Per-axis sizes rather than one `scale`, because the two axes differ. The
 * capture is an SVG, so drawing it at the asked-for size is a true render at
 * that size and not an upscale of a smaller one.
 */
const rasterize = async (
  element: HTMLElement,
  scaleX: number,
  scaleY: number,
  options: CaptureRegionOptions = {},
): Promise<HTMLImageElement> => {
  // Layout size, not `getBoundingClientRect()`: the parked host wears the
  // presented pose while a Surface is held on the page, and a rect read
  // through that matrix is the element's SCREEN size. Asking for a raster
  // sized by it makes the texture resize every frame the pose moves, which
  // is a visible jitter on a card being lifted (2026-09-11).
  //
  // The raster rounds the box as the store does, so it covers the store.
  const layout = options.clip && options.retainRootLayout ? { width: element.offsetWidth, height: element.offsetHeight } : null
  const [layoutWidth, layoutHeight] = untransformedBox(element)
  const box = { width: options.clip?.width ?? layoutWidth, height: options.clip?.height ?? layoutHeight }
  const capture = await snapdom(element, {
    // `snapdomFonts` supplies the faces instead. snapDOM's own pass re-derives
    // and re-embeds them on every capture, and on WebKit it also waits out a
    // font probe of four animation frames per capture — 137 ms of wall time
    // at 30 fps against 14 ms with the faces supplied, same five faces and
    // the same 317 KB payload (2026-09-12, decisions.md #62). Setting this
    // false WITHOUT supplying the faces is a fidelity regression that reads
    // as a larger win: the payload collapses to 41 KB and text rasterizes
    // with fallback metrics.
    embedFonts: false,
    clip: options.clip,
    invalidate: options.invalidate,
    // The element is the parking frame. Its padding holds the Surface root's
    // outline and shadows (decisions.md #97), so they are ordinary descendants
    // here and survive this option, which strips only the frame's own.
    outerShadows: false,
    // Mount the clone once and pin every box that disagrees with the live
    // DOM. Without it snapDOM warns `reconcile-risk` on any subtree holding
    // inline or table-cell text — it keeps natural width and may re-wrap —
    // and a Surface is a copy of a page the user is looking at, so a re-wrap
    // is a visible difference between the two. Measured 2026-09-11 on
    // Flight's nine cards: 8-21 ms per capture either way, no separable cost.
    reconcile: true,
    plugins: options.selection && selectionPlugin ? [...capturePlugins, selectionPlugin(options.selection, announce)] : capturePlugins,
    // Keep each image's own bytes. By default snapDOM redraws an image at its
    // displayed size and re-encodes it: the gallery's 1280×720 JPEG came back
    // as 912×513, and its photo differed from the page on 93,292 px, Δ57, at
    // dpr 1 (2026-12-05, snapDOM 3.8.2). Without it the gallery's first
    // snapDOM dpr 1 handoff in gate:handoff-fidelity goes from 0 to 55,093 px.
    compress: false,
  })
  for (const warning of capture.warnings ?? []) announce(warning.code, warning.message)

  // Draw the capture's own SVG at the target size instead of asking
  // `toCanvas` for it. `toCanvas` resamples in WebKit: measured 2026-09-11 on
  // a Flight card at dpr 2, its raster carried a third less edge energy than
  // the same DOM (0.65x) and differed from the browser's own render on 8.3%
  // of pixels, where drawing the SVG here lands 3.8% and matches Chromium's
  // sharpness exactly. Uniform across the card — a plain border softened as
  // much as the text — so it is a scale, not a text-rendering difference.
  // It is also cheaper: 6 ms to 1 ms in WebKit, unchanged in Chromium.
  //
  // `toRaw()` is the serialized SVG on the default engine and costs nothing
  // to read; the PNG encode its docs warn about belongs to snapDOM's
  // experimental html-in-canvas engine, which this module never selects.
  const width = Math.max(1, roundDevicePx(box.width * scaleX))
  const height = Math.max(1, roundDevicePx(box.height * scaleY))
  const url = capture.toRaw()
  const sized = options.clip ? url : svgAtTexels(url, [width, height], [scaleX, scaleY])
  const normalized = layout ? normalizeRegionLayout(url, layout, capture.meta) : null
  const decodeFull = sized === url && !options.clip && hasUniformCaptureScale(capture.meta, width, height)
    ? options.decodeFull
    : undefined
  let image: HTMLImageElement
  if (decodeFull) {
    image = await decodeFull(url, width, height)
  } else {
    image = await loadSvgPicture(normalized
      ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(normalized))}`
      : sized)
  }
  if (normalized) retainNormalizedSvg(image, normalized.ownerDocument)
  // Callers use these dimensions when drawing, including a store resize
  // that happened while the SVG was being captured.
  image.width = width
  image.height = height
  return image
}

/** The snapDOM engine, to install yourself with `setCaptureEngine`. */
export const snapdomCaptureEngine: CaptureEngine = {
  name: 'snapdom',
  // A plain container, not a canvas. Whether a div at `opacity: 0` wearing a
  // `matrix3d` hit-tests its children and clips them to its own box the way
  // platform.md #21 measured for a canvas is UNMEASURED, so this engine
  // claims nothing and every presenter stays on the pointer relay, which
  // already works. A wrong `true` here would move the hit region to wherever
  // a flat quad would have been, with the panel still drawing correctly from
  // its texture and no error anywhere.
  native: false,
  // Each capture is a full raster, so a Surface part following its content
  // would re-rasterize about four times a second (decisions.md #64).
  honorsSurfaceLive: false,
  // snapDOM reads computed styles off a live document, so there is no
  // server-side answer — and asking for one must not throw. `in globalThis`
  // for the same reason the browser capability probe uses it: a Node process has no DOM
  // globals declared at all, and reading the name would be a ReferenceError.
  available: () => 'document' in globalThis,
  createSource: (content, width, height, options) =>
    withPictureFrame(createRasterizedSource(sourceRasterizer(rasterize), 'snapdom', content, width, height, options)),
  refusal:
    'munari: snapDOM capture needs a browser document. Server-render the page ' +
    'presentation and let useCaptureSupport() report capability after hydration.',
}

/**
 * Installs snapDOM when HTML-in-canvas is absent, or unconditionally with always: true.
 * Call it once at the app entry, before anything mounts: a Surface keeps the
 * engine it was made with.
 */
export function enableSnapdomCapture(options: SnapdomCaptureOptions = {}): void {
  const selector = options.isolatedTextInputs
  const fallback: CaptureEngine = selector
    ? {
        ...snapdomCaptureEngine,
        createSource(content, width, height, sourceOptions) {
          let regions: ReturnType<typeof createInputRegionRasterizer> | null = null
          let live = sourceOptions?.live === true
          let refreshPending = false
          let disposed = false
          const source = withPictureFrame(createRasterizedSource(sourceRasterizer(async (element, scaleX, scaleY, { selection } = {}) => {
            const invalidate = refreshPending
            refreshPending = false
            if (!regions && !disposed && element.querySelector(selector)) {
              // Without the code each capture is a whole one, and the next asks again.
              const code = await inputRegionCode.settled()
              // The source can be disposed while the import is pending; a rasterizer
              // created now would have no owner to dispose its observers and listeners.
              if (code && !disposed) regions = code.createInputRegionRasterizer(element, selector, rasterize)
            }
            if (invalidate) regions?.invalidate()
            if (live) regions?.invalidate()
            // The cached field and its text-only repaint hold no selection. It
            // changes neither, so they serve the next letter.
            if (live || selection) {
              return rasterize(element, scaleX, scaleY, { invalidate, selection })
            }
            return regions ? regions.rasterize(scaleX, scaleY) : rasterize(element, scaleX, scaleY, { invalidate })
          }), 'snapdom', content, width, height, sourceOptions))
          return {
            ...source,
            repaint(next) { refreshPending = true; regions?.invalidate(); source.repaint(next) },
            setLive(next) { live = next; regions?.invalidate(); source.setLive(next) },
            dispose() { disposed = true; source.dispose(); regions?.dispose() },
          }
        },
      }
    : snapdomCaptureEngine
  const engine = !options.always && htmlInCanvasEngine.available() ? htmlInCanvasEngine : fallback
  setCaptureEngine(engine)
  // Fetch and encode the document's faces now rather than inside the first
  // capture. A capture that beats the fetch embeds nothing and rasterizes that
  // one frame with fallback metrics.
  if (engine === fallback && 'document' in globalThis) {
    warmCaptureFonts()
    // Started here so that the first capture seldom has to wait for its answer.
    void shadowsNeedBitmap()
  }
}
