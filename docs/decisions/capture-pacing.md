# Decisions: capture engines and what a texture follows

How a capture engine is chosen, how snapDOM paces its captures, and which changes repaint a texture. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="60"></a>

## #60 — Capture is an engine, and the binding never asks which one

One capture engine is installed per document. HTML-in-canvas is the default. `enableSnapdomCapture()` from `@petepetrash/munari/snapdom` installs snapDOM only where HTML-in-canvas is missing, and `{ always: true }` forces it. `SurfaceStatus.engine` names the active engine.

The binding reads only properties of `DomTextureSource`, never the engine's name:

- `drawTrailsPaint` is true where a draw can trail its paint, as on HTML-in-canvas. Such a source gets a second upload, one canvas frame after the paint. Waiting by page frames was rejected, because a `frameloop="manual"` canvas must settle by stepping alone.
- `drawsBrowserPaint` is true where the source shows the browser's own paint, as on HTML-in-canvas. Only then does the lifting copy draw the selection (#91, #96).
- `DomPaintReceipt.changesDuringPaint` counts changes that landed during an asynchronous raster.

A rasterizing engine captures once per request, at most every 150 ms (`CAPTURE_GAP_MS`, from the end of the last capture). A draw that fails throws, and the last good receipt stays current. Captures do not share one first-in, first-out queue, which froze dragging. `captureEngines.test.ts` and `probe:gpu-pad-transitions` check this.

What the hand moves is captured sooner (`handDueAt`). The rest after a capture is four times what it took over 8 ms, up to 150 ms or the length of the capture, whichever is longer. This covers a change made while a pointer pressed on the content moves, and for 150 ms after its last move or its release. It also covers a changed text selection. Content that changes by itself during a drag cannot be told apart, so it follows the same pace until the pointer rests.

A `useElementCapture` source is given a copy of a page element, so it never hears the user's hand. `hearInput` names the page element, and a drag on it gets this pace too. A drag beside the element asks for no capture, and neither does a change the element makes by itself, unless it is `live`. `hearInput` only hears input. `Surface` asks separately for the caret and selection of its live node (`retouches.follow`), because an element copy shows neither (#91, #140). `elementCapture.test.ts` checks this.

Dragging a slider in Safari 27.2 (M5, 60 Hz, 2026-12-30, 5 page loads a card, 95% intervals over the loads or blocks of one scripted drag) gave:

| A capture takes | Thumb behind the hand | Frames over 20 ms | Scene |
| --- | --- | --- | --- |
| 3 to 10 ms (6 to 12 before) | 6 frames to 1 | at most 1.5 points more | 60 fps |
| 20 ms | 6.5 frames to 2.8 | 7 points more (1 to 13) | 0.3 fps less (0.8 less to 0.2 more) |
| 53 ms | 4.6 frames, as before | 1 point more (-1 to 3) | 0.4 fps less (1.4 less to 0.5 more) |

Two of these miss the limits set before the run: 5 points more frames over 20 ms, on the 20 ms card, and 1 fps less, on the 53 ms card. The pace stands because the scene loses under half a frame a second on each. A text selection on the 53 ms card trails more than it did, 3.0 frames instead of 1.7, and the scene draws 29 fps instead of 20 (3 loads, exploratory).

A rest of nothing was rejected, because it cut the scene on the slowest card from 33 to 18 fps. Keeping 150 ms for any capture longer than a frame was rejected too. It would spare the scene those late frames, but leave the thumb 6.5 frames behind. A display at 120 Hz was not measured. `handPace.test.ts` and `probe:drag-pacing` check this.

<a id="62"></a>

## #62 — snapDOM pays for fonts once and paces a live source by a period

snapDOM's own font pass is off (`embedFonts: false`), because it re-encodes every face on each capture and waits four frames in WebKit (platform.md #31). `snapdomFonts.ts` supplies the faces a subtree uses, encoded once per document. It warns `munari-font-sheet-unreadable` once for a stylesheet it cannot read.

A capture runs from clone to serialize without yielding a frame. snapDOM copies styles during the clone and reads live layout after it, so a yield makes one image show two moments of a transition. The clone needs the answer of WebKit's shadow test (platform.md #62), so a capture asked for before the test has finished waits for it before it reads the page.

A capture that is due starts after the browser's next frame, in a task of its own (`CaptureClock.afterFrame`), whoever asked for it. Without that frame, the page's own answer to a press and the capture ran in one task, and Safari drew nothing until both were done. With it, the longest stop after Distortion Wave's first press went from 63 to 39 ms, and after the first drag in Flight from 51 to 26 ms (medians on an M5, 2026-12-30). The wait delays the picture of a typed letter by about 14 ms. Copying the content once before the press, to pay snapDOM's first-use cost early, did not shorten the stop. A hidden page draws no frames, so a capture due there starts at once.

A live source starts a capture at most every 250 ms (`LIVE_PERIOD_MS`, from the start), and the longer of this and the gap in #60 applies. Without the period, a live source spends the time saved on fonts on more captures. A hover is captured after the pointer rests for 100 ms (`HOVER_SETTLE_MS`), and only if the hovered or pressed elements changed.

A pressed look is captured as soon as it shows. A finger's shows only once the finger rests or taps ([#39](input.md#39)), because a press may be the start of a swipe, and a capture stops the page while the content moves. A tap's look stays until a picture has it. While a finger that slid is still down, the only picture is the one that takes away the press it slid off. What the content changes in answer to a press is still captured without waiting for the finger.

`isolatedTextInputs` opts declared text fields into region capture, which redraws only the field's border box. Focus, layout, density, effect and resource changes take a full capture. So do unrelated content, fractional density or origin, transformed or filtered ancestors, and `live` sources. A region is cropped by a CSS shift of the whole layout. A smaller or moved HTML viewport changes Chrome's edge samples, and WebKit ignores a `viewBox` offset for positioned HTML (platform.md #59). Its pixels are copied from a side canvas, because drawing under a canvas clip on GPU storage changed the focus ring's corners. The CPU clip extends 1 CSS px beyond the focus ring.

On CPU-backed canvases a field's text is drawn with Canvas 2D only after a test canvas reproduces the accepted pixels exactly. GPU-backed canvases keep the SVG path, because the readback raised input latency. A complete bitmap is reused only when the input event version also matches. The reuse test compares computed styles property by property and keeps their CSS string, because building those strings took about 90% of its time (Controls, development build, 4× CPU slowdown, 2026-10-14). A retained background bitmap is capped at 8 MiB, or 16 MiB while a replacement is pending. The region adapters fall back to a full capture on output they do not recognize.

`snapdomFonts.test.ts`, `captureEngines.test.ts`, `gate:input-regions` and `probe:gpu-pad-transitions` check this.

<a id="64"></a>

## #64 — What a texture follows, and where `live` applies

Without `live`, a texture keeps its picture until a reason to repaint arrives, on every engine. `PAINT_EVENTS` in `inputWindow.ts` lists the DOM events that count: user input on the content, scroll, an image loading, and a transition or animation starting or ending. A font loading, a resize, an explicit `repaint()` and a change within 150 ms of user input (`INPUT_WINDOW_MS`) also count. A transition or animation on an ancestor counts when the content's root shows the ancestor's value of a property it animates (`ancestorMotion.ts`). The middle of an animation does not count, and neither does a scroll that `restoreScroll` caused. A painted host outranks `live` (#63).

Writing an `aria-*` or `data-*` attribute is a change only when it can reach the picture. It can when a style rule reads the attribute, in a selector or through `attr()`, in the page's stylesheets, adopted ones included, or in a shadow tree above or below the content. It can when the capture reads the attribute itself. Every write counts in content that holds a custom element or stands in one, because the element's code can answer it. So does every write while the page has a stylesheet it cannot read, such as a cross-origin font sheet without CORS. A write that arrives with a changed form control counts too. `unseenAttributes.ts` owns this rule for the raster engine, for `/gpu`, and for the copies behind `useElementCapture` and `ElementSurface`. Three things are not noticed: a rule edited in place, a closed shadow root on a built-in element, and a script that answers the attribute by drawing into a canvas. Call `repaint()` after them.

A Surface part's `live` takes effect only on an engine whose `honorsSurfaceLive` is true. HTML-in-canvas sets it, because following content costs one compositor paint per change. snapDOM does not, because each capture is a full raster. There a live part is published as not live, so the canvas holds its motion (#66) and `useFreezeSurface()` turns true (#67). Content that must change in the scene on every engine calls `useSurfaceRefresh()`. `useElementCapture` and `CaptureContent` keep `live` on every engine, because their texture is their only display.

`<Surface liveFallback>` chooses what a live part does where `honorsSurfaceLive` is false: `'freeze'`, the default, or `'page'`, which keeps it on the page. The root entry keeps `<video>` on the page.

The source host reads the field from the engine that built the part's source, so a later `setCaptureEngine` leaves existing parts as they are. `captureEngines.test.ts` and `SurfaceRoot.test.tsx` check this.

<a id="157"></a>

## #157 — snapDOM's pictures load in a hidden frame that is replaced

Each capture becomes an SVG picture whose address is the whole copy, 322,642 characters for one Genie window. Safari keeps every address a document loaded until that document goes ([platform #67](../platform/webkit.md#item-67)), so a page's memory grew with each capture. `snapdomPictureFrame.ts` loads these pictures in an empty `<iframe>` instead, and replaces it after 16 million characters. Safari then lets go of the addresses with the frame's document.

Two demos were dragged 200 times each in the iOS 27.2 Simulator, two loads with the frame and two without (2027-01-01). Given here is the rise of the page process, footprint plus reclaimable pages, from drags 20–70 to drags 150–200. Gallery rose by 516 and 535 MB without the frame, and by 45 and 54 MB with it. Genie rose by 491 and 448 MB without it, and by 117 and 110 MB with it. What still grows in Genie is not found. It rose by 69 and 77 MB when every capture reused one address per window size, in twice as many captures.

Every browser does the same. The pictures were equal to the pixel in Chrome, WebKit and Firefox. The median capture took under 0.5 ms longer, on captures of 3 to 5 ms.

The picture is the page's own `new Image()`, adopted into the frame's document before it gets its address. An image the frame made would fail `instanceof HTMLImageElement`. A decoded picture still draws after its frame is gone, so a full frame goes once nothing loads in it, and nobody reports that a picture was drawn.

The frame stands beside `<body>`, in the closed shadow root of one element with `display: none`. It takes no space and no focus, and it is not in the accessibility tree. A replacement inside that root wakes no observer of the page. Each snapDOM source holds the frame until it is disposed. The element goes with the last one.

Making a frame takes 2 to 4 ms, so a full one serves on until the browser is idle, for at most a second. Safari has no idle callback, so there the replacement runs right after a frame is drawn. Made at the moment a picture needed it, the new frame delayed that picture by about 4 ms. The first picture after a page mounts its first snapDOM source does wait for its frame.

Where script may not read the frame, as in a sandboxed page without `allow-same-origin`, the page loads the pictures itself. So it does when a load in the frame fails. A policy of `frame-src 'none'` does not stop the frame.

One growth stays. To copy a `<canvas>`, or a `<video>` that has not played, snapDOM itself loads a PNG of it in the page. Each changed picture then adds its address to Safari's list.

Rejected: a `blob:` address is short, but Chrome refuses to read a canvas that drew an SVG with HTML from one. snapDOM has such a frame for its own pictures, but it does not export it, and it uses it only after the step where Munari takes the SVG.

The shadow test in `snapdomSvgShadows.ts` stays in the page. It loads one short address, always the same. `snapdomPictureFrame.test.ts` checks the frame's life and both ways back to the page.
