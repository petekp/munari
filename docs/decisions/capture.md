# Decisions: capture and paint

Rules for turning DOM content into textures: capture engines, alpha, storage and pacing. Density and the pixel grid are in [density.md](density.md). Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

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

<a id="60"></a>

## #60 — Capture is an engine, and the binding never asks which one

One capture engine is installed per document. HTML-in-canvas is the default. `@petepetrash/munari/snapdom` is opt-in: `enableSnapdomCapture()` installs snapDOM only where HTML-in-canvas is missing, and `{ always: true }` forces it. `SurfaceStatus.engine` names the active engine.

The binding talks only to `DomTextureSource`. `host` is the node that holds the parked subtree, and `setHostPainted` shows or hides the host's pixels in the engine's own way. A source starts hidden. A rasterizer takes a per-axis scale and blits at natural size. `DomPaintReceipt.changesDuringPaint` counts changes that landed during an asynchronous raster. Only a source whose draw can trail its paint (`drawTrailsPaint`, true for HTML-in-canvas) gets a second upload. A texture that waits for that commit waits one canvas frame past the paint's read, in both bindings, so a `frameloop="manual"` canvas settles the wait by stepping alone. Measured 2026-12-11 on m2 (Chrome 159, native capture) by `probe:gpu-pad-transitions` with `GPT_STEPPER=3`, which runs its fixture on `frameloop="manual"` stepped three times in each page frame: counting canvas frames or page frames drew only the picture before or after the change in all 7 cases. Counting canvas frames showed the new paint one page frame sooner in 2 of them. Only a source that shows the browser's own paint (`drawsBrowserPaint`, true for HTML-in-canvas) gets the selection drawn on its lifting copy (#91, #96).

A rasterizing engine captures once per request, at most every 150 ms (`CAPTURE_GAP_MS`, measured from the end of the last capture). A draw that fails throws, and the last good receipt stays current. Captures do not share one global first-in, first-out queue, which froze dragging in 26 of 33 screenshots.

<a id="62"></a>

## #62 — snapDOM pays for fonts once and paces a live source by a period

snapDOM's own font pass is off (`embedFonts: false`). `snapdomFonts.ts` supplies the faces a subtree uses, from `@font-face` text encoded once per document. It reads each stylesheet, including `@import` and cross-origin text, and warns `munari-font-sheet-unreadable` once for a sheet it cannot read.

Encoding fonts once by itself raised blocked time in Safari Low Power Mode from 163 ms to 396 ms per 4 s, because a live source spent the saving on more captures. With the live period below it fell to 115 ms (2026-09-12).

A capture runs from clone to serialize without yielding a frame. snapDOM copies the styles during the clone, and `reconcile` reads live layout after it. A frame yielded between them made one image show two moments of a transition. During a 300 ms slide, a shadow fell 8.9 px short of a bar read from the same image (`probe:gpu-pad-transitions`, hosted CI runner, 2026-12-13). What dropping the yield costs Safari is unresolved. The run used Safari 18.6 on genie's windows in a Tart VM on the M2, with 8 pairs of blocks alternating with and without the yield in one page load, 56 captures each (2026-12-13). Within 600 ms of each capture, time past the median frame of 24 ms grew by 3 ms at the median over pairs, with a 95 % bootstrap interval of −117 to +32 ms. The loaded VM ran the scene at about 42 fps, below the 50 fps the run's plan required, so a cost of up to about one frame is not excluded.

A live source starts a capture at most every 250 ms (`LIVE_PERIOD_MS`, measured from the start), and the longer of this period and the gap in #60 applies. A hover is captured after the pointer rests for 100 ms (`HOVER_SETTLE_MS`), and only if the hover chain changed.

`isolatedTextInputs` opts declared text fields into region capture, which redraws only the field's border box. Focus, layout, density, effect and resource changes take a full capture, and so do unrelated content, fractional density or origin, transformed or filtered ancestors, and `live` sources. A region keeps the HTML viewport at full size and zero origin, and crops only through the SVG `viewBox`. The field's pixels are copied from a side canvas, where the region was drawn at its source origin without a canvas clip. On GPU storage in Linux Chrome 158 (CI run 48112003925), drawing it under a clip changed the antialiasing of the focus ring's corners on 73 px, by up to 34 levels (2026-12-08). The CPU clip extends 1 CSS px beyond the focus ring.

On CPU-backed canvases, a field's text is drawn with Canvas 2D only after a test canvas reproduces the accepted field's pixels exactly. GPU-backed canvases keep the SVG path, because the readback raised input latency. A complete bitmap is reused only when the input event version also matches. Each retained background bitmap is capped at 8 MiB of RGBA pixels, or 16 MiB while a replacement is pending. The region adapters (`snapdomInputRegions.ts`, `snapdomFullBackground.ts`) always return a complete image to core and fall back to a full capture on output they do not recognize.

<a id="64"></a>

## #64 — What a texture follows, and where `live` applies

Without `live`, a texture keeps its picture until a reason to repaint arrives, on every engine. Engines differ in cost and pacing (#60, #62), not in what they follow without `live`.

`PAINT_EVENTS` in `inputWindow.ts` lists the reasons that count whatever `live` says: user input on the content, scroll, a font or image loading, a transition or animation starting or ending, a resize, and an explicit `repaint()`. The middle of an animation is not a reason. A painted host outranks `live` (#63). A scroll that `restoreScroll` caused is not a reason. A failed native paint keeps pending explicit requests for the next compositor callback.

A Surface part's `live` takes effect only on an engine whose `CaptureEngine.honorsSurfaceLive` is true. HTML-in-canvas sets it, because following content costs one compositor paint per change. snapDOM does not, because each of its captures is a full raster that a live part would repeat at the #62 period. On snapDOM a live part is built and published as not live, so a canvas holding it holds its motion (#66) and `useFreezeSurface()` turns true (#67). Content that must change in the scene on every engine calls `useSurfaceRefresh()`.

When permanently resident animated or `<video>` cards want native DOM playback rather than frozen frames on an engine where `honorsSurfaceLive` is false, `<Surface>` accepts `liveFallback?: 'freeze' | 'page'` (default `'freeze'` to preserve #64). The Three entry keeps `<video>` native. For an exclusive `/gpu` handoff on HTML-in-canvas, a ready video without native controls or showing captions can warm the scene using an image of its decoded frame. The original video element is retained and supplies the scene pixels after presentation. On snapDOM, a video with `refresh="live" liveFallback="page"` stays on the page.

The source host reads the field from the engine that built the part's source. A later `setCaptureEngine` leaves existing parts on their engine's answer, and a part built afterwards publishes the new engine's answer. A custom engine must set the field. `useElementCapture` and `CaptureContent` keep `live` on every engine, because their texture is their only display.

On snapDOM, the lab scenes that declare `live` on a Surface hold still in the scene: Refraction, Gallery, Optics, Workspace and the analyze candidate. Genie declares `live` on quadrato, cerchio and scheda, drops it while a window rests in the dock, and takes it back when a restore flight starts.

`captureEngines.test.ts` runs the law over both engines. An untouched Surface with a CSS keyframe costs 1 capture in 3 s, against 361 when the native engine followed every frame. `SurfaceRoot.test.tsx` checks that a live part is built and published live only on HTML-in-canvas. Measured 2026-11-21 in headless Chrome 157 at 60 Hz: a live Genie window on HTML-in-canvas moved on every frame the canvas held it, and on snapDOM it was frozen on every held frame and took 3 to 5 captures. At each swap the capture is one frame behind the content, about 0.5 CSS px of a mark's motion. Three live Genie windows added 12 to 16 ms of main-thread work a second at 1x CPU, with the frame rate unchanged at 60. Docked, they painted as often and showed nothing, which is why Genie drops `live` there.

<a id="74"></a>

## #74 — Capture canvases use CPU storage on a software GPU

On a fallback adapter (`adapter.info.isFallbackAdapter`, as SwiftShader reports), capture canvases take CPU storage (`willReadFrequently`). Chrome copies a GPU-backed 2D canvas into a WebGPU texture by reading it back, which waits for every queued GPU frame: 299–564 ms per upload on a hosted SwiftShader runner, against 0–6 ms with CPU storage. Real GPUs keep GPU storage.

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
