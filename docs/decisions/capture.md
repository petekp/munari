# Decisions: capture and paint

Rules for turning DOM content into textures: capture engines, alpha, storage and pacing. Density and the pixel grid are in [density.md](density.md). Capture engines, snapDOM's pacing and what a texture follows are in [capture-pacing.md](capture-pacing.md). Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="5"></a>

## #5 — Every DOM-sourced texture is premultiplied and sampled encoded

A DOM-sourced texture uploads with `premultiplyAlpha = true` and `NoColorSpace`, so a sample returns the page's premultiplied sRGB values. Its materials blend `One / OneMinusSrcAlpha`. A node material masks the encoded sample with `applyCornerMask` and returns it through `encodedOutput`, or decodes it with `decodeSurfaceColor` and returns through `premultipliedOutput`. A stock material cannot decode, so cannot wear one.

Sampled encoded, it resamples like Chrome's CSS transform (platform.md #44). A moving card differed from the page on up to 10,759 px through an sRGB view, and on up to 1,822 sampled encoded. Coverage on linear color left round corners 10 levels off, and 2 on encoded color.

A 2D canvas store is already premultiplied. A straight-alpha upload bleeds white into edges.

<a id="12"></a>

## #12 — The capability check runs before a source is built

`createDomTextureSource` asks the installed capture engine whether it can run before building anything, and throws `UnsupportedPlatformError` when it cannot. A refused source owns no DOM, so no parked canvas is left in `document.body`. An app shows its unsupported-browser message before it mounts a Canvas, because an error thrown inside the React tree unmounts the whole tree. `detectHtmlInCanvas()` reports the two-part support check, and test harnesses stub both the canvas and the context half of the trial.

<a id="13"></a>

## #13 — A source adopts an unparented element and returns it on dispose

`createDomTextureSource` takes `string | HTMLElement`. Markup is parsed. An element is adopted only if it has no parent. A parented element is refused with a message naming `cloneNode(true)`, because `appendChild` would silently tear it from the consumer's page. Refusal happens before construction (#12), so the consumer's tree is untouched. `dispose()` returns the node unparented, exactly as it arrived, so React StrictMode can adopt the same node twice and no canvas leaks.

<a id="14"></a>

## #14 — GPU storage is reallocated by comparing sizes at upload

A Surface decides at upload time whether its GPU texture needs new storage. `uploadNeedsRealloc` in `packages/core/src/paint/textureStorage.ts` compares the canvas about to upload with the size the storage was allocated for. Nothing schedules a reallocation after a resize. Three allocates immutable storage once, so a shrink lands in one corner of the stale texture and a grow is rejected by the driver, with no JavaScript error either way. A comparison has nothing to re-arm, so a continuous resize cannot outrun it.

<a id="36"></a>

## #36 — Another material can sample a Surface that has only a source

`useSurfaceTextureOf(handle, part?)` returns another Surface's `THREE.Texture`, or null before that Surface's runtime exists. It never throws, so a material can mount first and bind later. The sampled Surface needs only content and a size. With no presenter it still captures, uploads and versions its texture, and its `ready` stays false, because readiness describes registered presenters. The runtime keeps one texture for its life, so the result is reference-stable and safe for `useSyncExternalStore`. A sampled Surface has no mesh, so it gets no pointer routing. `surfaceContext.test.ts` and `gate:refraction-arriving` pin this.

<a id="83"></a>

## #83 — `quality` scales the native pixel ratio, and `dpr` clamps after it

`SurfaceCanvas` takes `quality`: `'high'`, `'medium'`, `'low'`, or `{ renderScale }`. Each level is a fraction of `window.devicePixelRatio`: `high` 1, `medium` 0.75 and `low` 0.5. `high` is the default, so the canvas draws at the native ratio and #44 holds. The object form sets the fraction directly. A field left out takes `high`'s value, and a `renderScale` outside (0, 1] logs a development error and draws at `high`.

The canvas draws at the native ratio times the render scale, never below 1. When the native ratio is below 1, as at 67% zoom on a DPR-1 screen, it draws at the native ratio. A `dpr` range then clamps that ratio, a numeric `dpr` replaces it, and the display-scale correction multiplies last (`surfaceCanvasPixelRatio`). The level answers "what share of this screen", which an absolute `dpr` cannot say for an unknown screen and zoom. `dpr` stays the absolute limit, such as `[1, 2]` on a 5K display.

A level change passes a new ratio to R3F, which resizes the drawing buffer. The renderer is not replaced, and no Surface returns to the page. An `'auto'` capture that matches the canvas, through raster alignment or `match-dom` placement, rasterizes again at the drawn ratio on the next frame. One placed in perspective picks its density every 10th frame and changes after two agreeing picks, so on a `demand` canvas it follows only once the scene draws about 20 frames. A pinned `resolution` keeps its pin. The capture of a Surface on the page keeps the native ratio, because the page draws it.

`quality` sets only the pixel ratio. MSAA is fixed when the renderer starts, and it keeps R3F's 4 samples. Environment size, glass taps and finish layers change the material the author chose. Munari picks no level from the device or from frame time. A `PerformanceMonitor` recipe ships only after one run confirms it.

Measured with `instruments/quality/levels.mjs` on m2, Chrome headless, device scale 2, 2026-11-28. On the workspace scene, which is not fill-bound, `medium` took 88% of `high`'s frame time and `low` 82%. Frame time here is wall time from submitting 30 frames to the GPU queue finishing them, so it counts CPU encoding and GPU work together. These are medians of 3 rounds. Three repeat runs on 2026-12-01 gave 84% to 93% for `medium` and 84% to 93% for `low`, and the probe fails when the canvas width misses the level's ratio. The probe covers only the workspace, the one lab canvas that takes `quality`. A fill-bound glass bench, pixel identity at `high` and a level change at runtime were measured once on core-binding pages that have since moved to the `/gpu` runtime, and no current page repeats them. The pixel tables, frame data and their limits are in [docs/quality/](../quality/README.md). No pixel data exists at device scale 3, and phones were not measured. A capture that starts on the page seeds at the native ratio and rasterizes again at a lower level when it lifts; that cost on the first frame was not measured.

<a id="48"></a>

## #48 — Resize invalidation, lit sampling and release velocity

A capture resize invalidates immutable GPU storage when the size changes, never at the next frame. The source keeps its texture identity and the last complete raster.

Lit materials filter the encoded capture (#5) before they remove alpha and decode for lighting.

Pointer release velocity applies the 0.35 sampling filter once per missing sample, using the preceding event interval as the period. A pause drains momentum, and an immediate flick keeps it.

<a id="74"></a>

## #74 — Capture canvases use CPU storage on a software GPU

On a fallback adapter (`adapter.info.isFallbackAdapter`, as SwiftShader reports), capture canvases take CPU storage (`willReadFrequently`). Chrome copies a GPU-backed 2D canvas into a WebGPU texture by reading it back, which waits for every queued GPU frame: 299–564 ms per upload on a hosted SwiftShader runner, against 0–6 ms with CPU storage. Real GPUs keep GPU storage.

The rule holds for any 2D canvas that a scene redraws and uploads into WebGPU, and Knobs' room and corona canvases follow it (`knobsUploadCanvas.ts`). One storage for both adapters was measured and rejected. CPU storage everywhere moved Knobs' drawing onto the main thread on Metal: 81–85 ms a second against 6–8 ms with GPU storage ([platform.md #53](../platform/canvas-upload.md#item-53)). GPU storage everywhere stalls a software adapter. A picture the scene computes per pixel needs no canvas: Marble Hand writes its room's pixels into a `DataTexture`, which uploads with `writeTexture` on every adapter.

A context's storage is fixed at creation, so the kernel asks for the adapter at the first capture, before any capture canvas takes its context. An HTML-in-canvas paint that arrives first is skipped and repainted, and a snapDOM raster waits. After 3 s (`ADAPTER_WAIT_MS`) without an answer, captures take GPU storage.

Both `<SurfaceCanvas>` entries accept `softwareRendering?: 'page' | 'allow'` (default `'page'`). When `'page'`, `@petepetrash/munari/gpu` checks `isFallbackAdapter` before lazy-importing `gpuEngine`, and `@petepetrash/munari` checks `isFallbackAdapter` (plus `failIfMajorPerformanceCaveat: true` on its WebGL 2 fallback) before booting Three, keeping Surfaces on retained page DOM without frame stalls. Software CI runners (SwiftShader) pass `softwareRendering="allow"`.

<a id="105"></a>

## #105 — gate:input-regions accepts one level where the field sits in a translucent group

The input-region probe compares the source canvas with a fresh full snapDOM capture on every RGBA channel. Where an ancestor of the field, up to the capture root, has an opacity below 1, a pixel may differ by one level. Pete accepted this on 2026-12-08. Everywhere else the probe keeps zero tolerance, and in a translucent group a change of two levels or more still fails. The probe reads the ancestors' computed opacity at each comparison (`instruments/input-regions/run.mjs`), so the exception follows the page, not a list of case names.

On GitHub's hosted Ubuntu runner (Linux x86_64, Chrome 158), in the GPU storage pass, `group-opacity-first-edit` puts the field's parent at opacity 0.5. Its region capture differed from the full capture on 48,210 of the field's 53,120 px, each by one level, with the region darker on balance in R, G and B. All four runs that reached the case measured the same count (CI runs 48116779031, 48119191764, 48121304680 and 48125517969). On the M2 the case matches exactly. Crops of the same page differ or match depending on what part of the page the SVG covers, and size and origin changed together across the crops tried, so no rule was found that region capture could follow. The data does not say whether the region or the full capture moved. The CPU storage pass did not reach the case on the runner.

The deliberate one-pixel placement fault (`REGION_SHIFT_PATCH=1`) still fails, at the first typing case, before any translucent case.

<a id="119"></a>

## #119 — Surface shaders discard only alpha an 8-bit target stores as zero

Every Surface shader discards a fragment only below `ALPHA_DISCARD_FLOOR`, half an 8-bit level (0.5 / 255). Core owns the value. The library's WGSL and TSL read it, the root entry exports it for node materials, and `@petepetrash/munari-cli/author` re-exports it to TypeGPU materials, which `munari compile` inlines. A fragment whose alpha the canvas stores as one level or more draws, so the scene keeps the faint pixels the page's copy keeps. `gate:handoff-fidelity` accepts no difference on gpu-studio's flight card.

The floors used to be separate literals: 0.004 in the library's plane, pad and finish materials and most compiled materials, 0.002 in the shadow and silhouette passes and three lab materials, and 0.001 in the logo. Alpha 1/255 is 0.0039, so 0.004 discarded pixels the page stores at one level. With custom materials drawing the pad on `/gpu` (#97), gpu-studio's flight, note and card-selection handoffs differed by exactly one level on 7,316 px at DPR 1 and 29,372 px at DPR 2, on both engines and in both directions, all on fully covered pixels (m2, 2026-12-08 and 2026-12-11). The gate accepted that difference until every floor was lowered to 0.002, which took all 24 rows to 0 px (m2, 2026-12-11).

The fault `discard-floor` raises the floor to 0.004 and must fail every handoff of the three steps. `interior-shade` must fail them too. Each failed all 24, on both engines, device scales and directions (m2, 2026-12-11).

<a id="143"></a>

## #143 — A refreshed copy is updated in place

Munari keeps an inert copy of a Surface's or a captured element's content in the page, and refreshes it on hover, press, focus and every content change. A refresh writes the differences onto the copy already there (`installCopy.ts`). It keeps as many children of each element as it can without reordering them, matched by tag, so a control stays when content is added or removed around it. A refresh used to replace the whole copy. That added clickable elements to the page during a tap, and iOS WebKit then sends no click ([platform.md #56](../platform/webkit.md#item-56)).

This covers every copy that is refreshed: a Surface's capture and its `/gpu` lifting copy, `useElementCapture`, `ElementSurface`, and a copy an app refreshes with `VisualCopy.installIn(parent)`. `attached()` stays for a copy something else inserts once, such as a `useCaptureTransition` snapshot.

Two kinds of node are always replaced: a canvas, whose bitmap a comparison of the DOM cannot see, and an element from the caller's `replace`, which can hold listeners. The controls around them stay.

An updated copy must paint like a fresh one. A fresh copy has no earlier style to transition from, so `style.css` turns CSS transitions off inside `[data-munari-copy]`. Without that stylesheet, a capture can show a copy part-way through a transition. An author's `transition` marked `!important` still runs when it is inline, or in a cascade layer declared before `munari`. A kept animation may be paused by a hold that has ended, or may run while its original is paused, so `matchMotion` sets its play state as well as its time (#66). It also starts a kept animation over when the original plays it again, and cancels one left paused after the original has ended. Inline styles are written through `element.style`, because a content security policy without `'unsafe-inline'` ignores a `style` attribute that a script sets.

Two alternatives failed on the iOS 26.2 Simulator. An `inert` copy still lost the click, 0 of 5. A `visibility: hidden` copy captured blank, and a child with `visibility: visible` still lost the click.

What this leaves: a control that newly appears during a tap still costs that tap its click, which WebKit does without Munari too. The page's hidden placeholder, rebuilt while the scene holds the content, is still replaced whole. `/gpu` copies and a physical iPhone were not measured.
