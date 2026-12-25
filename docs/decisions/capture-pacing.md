# Decisions: capture engines and what a texture follows

How a capture engine is chosen, how snapDOM paces its captures, and which changes make a texture repaint. The other capture and paint rules are in [capture.md](capture.md). Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="60"></a>

## #60 — Capture is an engine, and the binding never asks which one

One capture engine is installed per document. HTML-in-canvas is the default. `@petepetrash/munari/snapdom` is opt-in: `enableSnapdomCapture()` installs snapDOM only where HTML-in-canvas is missing, and `{ always: true }` forces it. `SurfaceStatus.engine` names the active engine.

The binding talks only to `DomTextureSource`. `host` is the node that holds the parked subtree, and `setHostPainted` shows or hides the host's pixels in the engine's own way. A source starts hidden. A rasterizer takes a per-axis scale and blits at natural size. `DomPaintReceipt.changesDuringPaint` counts changes that landed during an asynchronous raster. Only a source whose draw can trail its paint (`drawTrailsPaint`, true for HTML-in-canvas) gets a second upload. A texture that waits for that commit waits one canvas frame past the paint's read, in both bindings, so a `frameloop="manual"` canvas settles the wait by stepping alone. Measured 2026-12-11 on m2 (Chrome 159, native capture) by `probe:gpu-pad-transitions` with `GPT_STEPPER=3`, which runs its fixture on `frameloop="manual"` stepped three times in each page frame: counting canvas frames or page frames drew only the picture before or after the change in all 7 cases. Counting canvas frames showed the new paint one page frame sooner in 2 of them. Only a source that shows the browser's own paint (`drawsBrowserPaint`, true for HTML-in-canvas) gets the selection drawn on its lifting copy (#91, #96).

A rasterizing engine captures once per request, at most every 150 ms (`CAPTURE_GAP_MS`, measured from the end of the last capture). A draw that fails throws, and the last good receipt stays current. Captures do not share one global first-in, first-out queue, which froze dragging in 26 of 33 screenshots.

<a id="62"></a>

## #62 — snapDOM pays for fonts once and paces a live source by a period

snapDOM's own font pass is off (`embedFonts: false`). `snapdomFonts.ts` supplies the faces a subtree uses, from `@font-face` text encoded once per document. It reads each stylesheet, including `@import` and cross-origin text, and warns `munari-font-sheet-unreadable` once for a sheet it cannot read.

Encoding fonts once by itself raised blocked time in Safari Low Power Mode from 163 ms to 396 ms per 4 s, because a live source spent the saving on more captures. With the live period below it fell to 115 ms (2026-09-12).

A capture runs from clone to serialize without yielding a frame. snapDOM copies the styles during the clone, and `reconcile` reads live layout after it. A frame yielded between them made one image show two moments of a transition. During a 300 ms slide, a shadow fell 8.9 px short of a bar read from the same image (`probe:gpu-pad-transitions`, hosted CI runner, 2026-12-13). Dropping the yield cost Safari no frames a paired run could detect: Safari 18.6, genie's windows, a Tart VM on the M2 at 52 fps, 8 counterbalanced pairs of blocks in one page load, 56 capture windows each (2026-12-13). Time past the 19 ms median frame in the 600 ms after a capture did not change (paired mean −0.4 ms; t interval −30 to +10 ms, so up to half a frame stays possible). The longest task grew 3 ms (95 % interval +0.9 to +5.3 ms), as the clone and the serialize now run as one task.

A live source starts a capture at most every 250 ms (`LIVE_PERIOD_MS`, measured from the start), and the longer of this period and the gap in #60 applies. A hover is captured after the pointer rests for 100 ms (`HOVER_SETTLE_MS`), and only if the hover chain changed.

`isolatedTextInputs` opts declared text fields into region capture, which redraws only the field's border box. Focus, layout, density, effect and resource changes take a full capture, and so do unrelated content, fractional density or origin, transformed or filtered ancestors, and `live` sources. A region keeps the HTML viewport at full size and zero origin, and crops only through the SVG `viewBox`. The field's pixels are copied from a side canvas, where the region was drawn at its source origin without a canvas clip. On GPU storage in Linux Chrome 158 (CI run 48112003925), drawing it under a clip changed the antialiasing of the focus ring's corners on 73 px, by up to 34 levels (2026-12-08). The CPU clip extends 1 CSS px beyond the focus ring.

On CPU-backed canvases, a field's text is drawn with Canvas 2D only after a test canvas reproduces the accepted field's pixels exactly. GPU-backed canvases keep the SVG path, because the readback raised input latency. A complete bitmap is reused only when the input event version also matches. The test for reuse compares each element's computed styles property by property and keeps their CSS string, because building those strings took about 90% of the test's time (Controls, development build, 4× CPU slowdown, 2026-10-14). Each retained background bitmap is capped at 8 MiB of RGBA pixels, or 16 MiB while a replacement is pending. The region adapters (`snapdomInputRegions.ts`, `snapdomFullBackground.ts`) always return a complete image to core and fall back to a full capture on output they do not recognize.

<a id="64"></a>

## #64 — What a texture follows, and where `live` applies

Without `live`, a texture keeps its picture until a reason to repaint arrives, on every engine. Engines differ in cost and pacing (#60, #62), not in what they follow without `live`.

`PAINT_EVENTS` in `inputWindow.ts` lists the reasons that count whatever `live` says: user input on the content, scroll, a font or image loading, a transition or animation starting or ending, a resize, and an explicit `repaint()`. A transition or animation on an ancestor counts too when the content's root shows the ancestor's value of a property it animates, such as a custom property its shadow reads (`ancestorMotion.ts`). Heard only inside the content, a `<body>` transition of `--room` left a snapDOM card at its first picture after the transition ended (`probe:gpu-pad-transitions` custom-live, m2, 2026-12-13). The middle of an animation is not a reason. A painted host outranks `live` (#63). A scroll that `restoreScroll` caused is not a reason. A failed native paint keeps pending explicit requests for the next compositor callback.

A Surface part's `live` takes effect only on an engine whose `CaptureEngine.honorsSurfaceLive` is true. HTML-in-canvas sets it, because following content costs one compositor paint per change. snapDOM does not, because each of its captures is a full raster that a live part would repeat at the #62 period. On snapDOM a live part is built and published as not live, so a canvas holding it holds its motion (#66) and `useFreezeSurface()` turns true (#67). Content that must change in the scene on every engine calls `useSurfaceRefresh()`.

When permanently resident animated or `<video>` cards want native DOM playback rather than frozen frames on an engine where `honorsSurfaceLive` is false, `<Surface>` accepts `liveFallback?: 'freeze' | 'page'` (default `'freeze'` to preserve #64). The Three entry keeps `<video>` native. For an exclusive `/gpu` handoff on HTML-in-canvas, a ready video without native controls or showing captions can warm the scene using an image of its decoded frame. The original video element is retained and supplies the scene pixels after presentation. On snapDOM, a video with `refresh="live" liveFallback="page"` stays on the page.

The source host reads the field from the engine that built the part's source. A later `setCaptureEngine` leaves existing parts on their engine's answer, and a part built afterwards publishes the new engine's answer. A custom engine must set the field. `useElementCapture` and `CaptureContent` keep `live` on every engine, because their texture is their only display.

On snapDOM, the lab scenes that declare `live` on a Surface hold still in the scene: Refraction, Gallery, Optics, Workspace and the analyze candidate. Genie declares `live` on quadrato, cerchio and scheda, drops it while a window rests in the dock, and takes it back when a restore flight starts.

`captureEngines.test.ts` runs the law over both engines. An untouched Surface with a CSS keyframe costs 1 capture in 3 s, against 361 when the native engine followed every frame. `SurfaceRoot.test.tsx` checks that a live part is built and published live only on HTML-in-canvas. Measured 2026-11-21 in headless Chrome 157 at 60 Hz: a live Genie window on HTML-in-canvas moved on every frame the canvas held it, and on snapDOM it was frozen on every held frame and took 3 to 5 captures. At each swap the capture is one frame behind the content, about 0.5 CSS px of a mark's motion. Three live Genie windows added 12 to 16 ms of main-thread work a second at 1x CPU, with the frame rate unchanged at 60. Docked, they painted as often and showed nothing, which is why Genie drops `live` there.
