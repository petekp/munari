# Decisions: capture and paint

How DOM content becomes a texture: alpha, sources, storage and copies. Engines and pacing are in [capture-pacing.md](capture-pacing.md), and density is in [density.md](density.md). Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="5"></a>

## #5 — Every DOM-sourced texture is premultiplied and sampled encoded

A DOM-sourced texture uploads with `premultiplyAlpha = true` and `NoColorSpace`, so a sample returns the page's premultiplied sRGB values. Its materials blend `One / OneMinusSrcAlpha`. A node material masks the encoded sample with `applyCornerMask` and returns it through `encodedOutput`, or decodes it with `decodeSurfaceColor` and returns it through `premultipliedOutput`. A stock material cannot decode, so it cannot wear one.

Sampled encoded, a moving card resamples like Chrome's CSS transform. Sampled through an sRGB view, or with coverage on linear color, it does not (platform.md #44). A 2D canvas store is already premultiplied, and a straight-alpha upload bleeds white into edges. `surfaceMaterials.test.ts` and `gate:handoff-fidelity` check this.

<a id="12"></a>

## #12 — The capability check runs before a source is built

`createDomTextureSource` asks the capture engine whether it can run before it builds anything, and throws `UnsupportedPlatformError` when it cannot. A refused source leaves no parked canvas in the page. An app shows its unsupported-browser message before it mounts a canvas, because an error thrown inside the React tree unmounts the whole tree. `captureEngines.test.ts` checks this.

<a id="13"></a>

## #13 — A source adopts an unparented element and returns it on dispose

`createDomTextureSource` takes markup or an element. It refuses an element that has a parent, with a message naming `cloneNode(true)`, because `appendChild` would silently take it out of the consumer's page. `dispose()` returns the element unparented, as it arrived, so React's Strict Mode can adopt it twice. `captureEngines.test.ts` checks this.

<a id="14"></a>

## #14 — GPU storage is reallocated by comparing sizes at upload

`uploadNeedsRealloc` (`packages/core/src/paint/textureStorage.ts`) compares the canvas about to upload with the size its GPU texture was allocated for. Three allocates immutable storage once. Without this, a smaller canvas lands in one corner of the old texture and the driver rejects a larger one, with no JavaScript error. Scheduling the reallocation after a resize was rejected, because a continuous resize outruns it. `textureStorage.test.ts` checks this.

<a id="36"></a>

## #36 — Another material can sample a Surface that has only a source

`useSurfaceTextureOf(handle, part?)` returns another Surface's `THREE.Texture`, or null before that Surface's runtime exists. The sampled Surface needs only content and a size. With no presenter it still captures, uploads and versions its texture, and the runtime keeps one texture for its life. Its `ready` stays false, because readiness describes presenters. It has no mesh, so it gets no pointer input. `surfaceContext.test.ts` checks this, and so does `gate:refraction-arriving`, which runs only by hand.

<a id="83"></a>

## #83 — `quality` scales the native pixel ratio, and `dpr` clamps after it

The root entry's `SurfaceCanvas` takes `quality`: `'high'` (1, the default), `'medium'` (0.75), `'low'` (0.5), or `{ renderScale }`. The value is a fraction of `window.devicePixelRatio`. A `renderScale` outside (0, 1] logs a development error and draws at `high`. A share suits a screen whose pixel ratio and zoom the author does not know. `dpr` stays the absolute limit, such as `[1, 2]` on a 5K display.

`surfaceCanvasPixelRatio` multiplies the native ratio by the render scale and never goes below 1. That floor is a convention, one canvas pixel per CSS pixel. When the native ratio is itself below 1, it draws at the native ratio. A `dpr` range then clamps the result, a numeric `dpr` replaces it, and the display-scale correction multiplies last.

A level change resizes the drawing buffer. It does not replace the renderer or return a Surface to the page. An `'auto'` capture follows it, a pinned `resolution` does not, and a Surface on the page keeps the native ratio because the page draws it.

`quality` changes only the pixel ratio. MSAA stays at R3F's 4 samples, which smooth the edges of tilted cards. Environment size, glass taps and finish layers would change the material the author chose. Munari picks no level from the device or from frame time.

`surfacePixelDensity.test.ts` checks the ratio. `probe:quality-levels`, run by hand, measures the Workspace scene: `medium` and `low` took 82–93% of `high`'s frame time there, because pixels are not what limits that scene (m2, Chrome headless, device scale 2, 2026-11-28 and 2026-12-01). No pixel data exists for these levels at device scale 3, and phones were not measured.

<a id="48"></a>

## #48 — Resize invalidation, lit sampling and release velocity

A resize invalidates GPU storage when the size changes, never at the next frame. The source keeps its texture and its last complete raster.

Lit materials filter the encoded capture (#5) before they remove alpha and decode for lighting.

Pointer release velocity applies the 0.35 sampling filter once for each missing sample, using the preceding event interval as the period. A pause drains momentum, and an immediate flick keeps it. `use1DOF.test.ts` checks this.

<a id="74"></a>

## #74 — Capture canvases use CPU storage on a software GPU

On a fallback adapter (`adapter.info.isFallbackAdapter`, as SwiftShader reports), a capture canvas takes CPU storage (`willReadFrequently`). Chrome uploads a GPU-backed 2D canvas there by reading it back, which waits for every queued frame. Real GPUs keep GPU storage, because CPU storage moves the drawing onto the main thread ([platform.md #53](../platform/gpu-raster.md#item-53)). So no single storage serves both.

The rule holds for any 2D canvas that a scene redraws and uploads into WebGPU, such as Knobs' (`knobsUploadCanvas.ts`). A picture computed per pixel needs no canvas: Marble Hand writes a `DataTexture`.

A context's storage is fixed when it is created, so the kernel asks for the adapter before any capture canvas takes its context. After 3 s (`ADAPTER_WAIT_MS`) without an answer, captures take GPU storage.

Both `<SurfaceCanvas>` entries take `softwareRendering?: 'page' | 'allow'`. The default, `'page'`, keeps Surfaces on the page when the adapter is a fallback, or when the root entry's WebGL 2 fallback reports a major performance caveat. CI on SwiftShader passes `'allow'`. `captureMemory.test.ts` and both `SurfaceCanvas.test.tsx` files check this.

<a id="105"></a>

## #105 — gate:input-regions accepts one level where the field sits in a translucent group

`gate:input-regions` compares a region capture with a full snapDOM capture on every channel, with no tolerance. Where an ancestor of the field, up to the capture root, has an opacity below 1, a pixel may differ by one level. The gate reads that opacity at each comparison, so the exception follows the page and not a list of cases.

GitHub's Linux runner differs by one level over most of such a field, and the M2 matches exactly (Chrome 158, 2026-12-08). The cause is not known.

<a id="119"></a>

## #119 — Surface shaders discard only alpha an 8-bit target stores as zero

Every Surface shader discards a fragment only below `ALPHA_DISCARD_FLOOR`, half an 8-bit level (0.5 / 255). Core owns the value. The library's WGSL and TSL read it, the root entry exports it, and `@petepetrash/munari-cli/author` exports it to TypeGPU materials. A higher floor drops faint pixels the page keeps: 0.004 is above alpha 1/255. `gate:handoff-fidelity` checks this, and its faults `discard-floor` and `interior-shade` must fail it.

<a id="143"></a>

## #143 — A refreshed copy is updated in place

Munari keeps an inert copy of captured content in the page, and refreshes it on hover, press, focus and every content change. A refresh writes the differences onto the copy already there, so a control stays when content is added around it. Replacing the copy would add clickable elements during a tap, and iOS WebKit then sends no click ([platform.md #56](../platform/webkit.md#item-56)). An `inert` copy loses the click too, and a `visibility: hidden` one captures blank.

This covers a Surface's capture and its `/gpu` lifting copy, `useElementCapture`, `ElementSurface`, and `VisualCopy.installIn(parent)`. `attached()` is for a copy something else inserts once, such as a `useCaptureTransition` snapshot. A canvas, whose bitmap a DOM comparison cannot see, and an element from the caller's `replace` are always replaced.

There are two ways to find the differences:

- A three.js Surface knows which node of its copy shows which node of its content, and writes only what each DOM change names (`surface/pageCopy.ts`). Hover, focus, field values, stylesheet rules and SVG attributes set through `baseVal` can change without a DOM change, so each update reads those again. It takes canvas bitmaps again when anything changed or the content scrolled. `useSurfaceRefresh()` reads every node again. Its two copies both work this way: the one in the capture while the page holds the content, and the page's hidden placeholder while the scene holds it. The placeholder is copied whole again only after it missed a change, while content was refused or the code for `id` rules was loading.
- Every other copy is made afresh and compared with the installed one, matching children by tag (`installCopy.ts`).

The first way exists because a whole copy costs too much on a large card. On a 1,000-element card in a three.js scene, the mouse going from row to row cost 27.3 ms of main-thread time a row with whole copies, and 15.1 ms this way. `/gpu` cost 7.7 to 9.1 ms the same day. It holds the page slot at a measured size, and keeps no copy while the scene has the content (M5, headless Chrome 159, HTML-in-canvas, 2026-12-30).

An updated copy must paint like a fresh one:

- `style.css` turns CSS transitions off inside `[data-munari-copy]`. Without that stylesheet a capture can show a copy part-way through one. An author's `transition` marked `!important` still runs when it is inline or in a cascade layer declared before `munari`.
- `matchMotion` sets a kept animation's play state as well as its time (#66).
- Inline styles go through `element.style`, because a content security policy without `'unsafe-inline'` ignores a `style` attribute that a script sets.

A control that newly appears during a tap still costs that tap its click, as it does without Munari. `installCopy.test.ts` and `pageCopy.test.ts` check the updates. Nothing automated checks iOS.

<a id="144"></a>

## #144 — The page's rules by id and name also match a copy

A copy drops every `id`, `for` and `form`, and a control's `name`, so that it cannot act on the live page. It keeps each value in `data-munari-id`, `-name`, `-for` or `-form`. While a Surface holds content with such a value, Munari extends the page's rules that name it, in memory: `#card button` becomes `#card button, :where([data-munari-id=card]):not(#card) button`. The added selector keeps the author's specificity. DevTools and `selectorText` show the longer selectors.

One registry on the document counts the holders, and a rule gets its own selector back when the last one unmounts. An `@scope` rule's limits cannot be written, so such a rule is replaced once and stays extended.

The code loads through `import()` when a Surface mounts with such a value, and the page keeps the content until it has. If the load fails, the Surface lifts without those rules until a retry gets them (#79). `createVisualCopy` returns its copy at once, so it imports the code statically.

Extended rules make a restyle of the whole page slower: 1.9 to 2.2 ms at 80 id rules and 120 elements, and 4.6 to 21.1 ms at 1,000 rules and 600 elements (m2, Chrome 159, 2026-12-23).

Rejected: writing computed styles onto the copy was slow and went stale on a theme change, and a second stylesheet for copies could not express `:not(#card)`. Writing only the lost declarations took 75 ms a copy at 1,000 id rules. Fixing the copy at the page's measured size left the content inside it wrong.

A stylesheet from another origin without CORS headers cannot be read, and development warns once for each. A rule a script adds reaches the copy at the next copy. `copiedNameRules.test.ts` and the `styled-id` steps of `gate:handoff-fidelity` check this.
