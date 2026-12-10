# Decisions: Surface API and presentation evidence

Rules for the public Surface components, placement, and the receipts that prove a frame reached the screen. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="24"></a>

## #24 — A frame counts as presented only when a receipt names it

A caller-owned canvas enters through `FrameSource`: a stable source identity, a generation that advances only on publish, fixed sRGB and alpha interpretation, and a notification after each write. The binding samples the generation inside Three's texture upload callback and releases it only after the target mesh renders. Several publications may merge into one upload. A `FrameDrawReceipt` names only the frame that went through both the upload and the draw. Setting `texture.needsUpdate` proves neither.

The frame path never goes through DOM adoption, layout, chrome or pointer forwarding. Frame input uses an unlit material without tone mapping by default, and premultiplied input uses a custom material (#5). `gate:frame-surface` checks the receipt sequence against framebuffer pixels.

<a id="25"></a>

## #25 — A draw releases a presenter only if it reached the screen with color

Mesh traversal is not visible presentation, because Three runs `onAfterRender` for color-disabled materials and off-screen targets. A `FrameDrawReceipt` keeps its upload-and-traversal meaning (#24). A handoff that releases another presenter uses a `PresentationRequirement` and a `PresentationReceipt`. Core accepts a receipt only when transfer, source and revision match and the drawn generation meets the minimum.

Readiness has two stages. A presenter proves the first with a `warm-up` draw (no color, depth or stencil writes) while lifting on a shared canvas, or with a color draw that reached the screen. Releasing another presenter needs the second: a color-writing draw. The binding qualifies a draw only when it targets the default framebuffer with color writes on. `presentationRoute(pass, hasHost)` classifies every pass for `FrameSurface` and `Surface.Mesh`. A draw into a render target counts only when the output mesh declared with `useSurfaceOutput` draws it with color. That output mesh stays outside `BundleGroup`, because cached bundles skip mesh callbacks. `gate:frame-surface` covers these cases on WebGPU and WebGL 2.

<a id="26"></a>

## #26 — Unmounting the last Surface forces one more render

DOM-backed and frame-backed Surfaces invalidate their React Three Fiber root when they unmount. A consumer may switch a Canvas from `always` to `demand` in the same commit that removes its last Surface, and removal alone schedules no render. Without that render, the transparent canvas keeps its last framebuffer, and a stale copy shows beside the restored page. The binding owns this extra render because it is part of releasing a presenter.

<a id="42"></a>

## #42 — Placement, renderer loss and routing follow the actual canvas and source

The binding projects client coordinates relative to the GL canvas's own client rectangle. Core mapping takes viewport-local coordinates. One shared frame observer reads placements, including position-only changes in an idle canvas, and invalidates only the placements that changed. A rotated block is measured from three zero-size probes, so the host stands in the block's own coordinates.

Renderer loss or unmount returns a handoff to its page hold and discards preparation evidence. Author intent survives, and recovery prepares again. A presenter owes no evidence while its mesh is outside the camera frustum. Development builds warn after 10 s (`WAIT_WARNING_MS`) when a requested presentation still waits for its host; the warning never forces a handoff.

Capture copies on the Controls fixture and the whole-page html and body fixtures stay at p95 ≤ 5 ms and max ≤ 12 ms, with no idle copies while a resting page or a pending scene preparation waits (`instruments/api-contracts/capture-cost.mjs`). The max was 8 ms. On m2 (headless Chrome 159, 2026-12-03) the html fixture's slowest copy over 20 runs had a median of 6.6 ms and a worst of 8.5 ms, 2 runs passed 8 ms, and an earlier run reached 10.8 ms. Its p95 stayed between 3.5 and 4.9 ms. At cd727d47 (2026-11-29) on the same host the html fixture had a p50 of 3.8 to 4.1 ms and a p95 of 4.3 to 4.5 ms, the same as now, so the copy cost did not change. The p95 bounds the cost of a copy; the max of 24 copies follows the host's worst moment.

<a id="43"></a>

## #43 — Surface is one live HTML component with explicit parts

`Surface` holds one live HTML tree and accepts `inScene`. Its explicit form is `Surface.Root`, `HTML`, `Scene`, `Mesh` and `Anchor`. `SceneSurface` presents HTML only in the scene, and `SceneSurface.Mesh` is one world unit high at the authored aspect ratio. `useElementCapture` observes native HTML in place. `CaptureContent` supplies separately authored pixels. `canvasId` selects the `SurfaceCanvas` with the matching `id`.

The public presentation is `page`, `scene` or `null`. Author intent stays `requestedInScene` during fallback. `onPresentationChange` reports the hold, and `onMotionComplete` reports the end of motion. Handles and drivers read raw progress, and `eased()` names a curve.

One mesh may display several named parts. `sampledParts` lists the extra sources its material samples. All must be usable before the mesh is ready, and its qualifying draw is their evidence. A color-disabled pointer proxy supplies routing only. A source or mesh registers when its resource appears. `layout="reflow"` removes the page slot only after a proven canvas presentation, and restores it on return.

A manual presenter (`Surface.Mesh presentation="manual"`) covers every declared part and reports only its final compositor draw. `useSurfaceBeforeRender` runs one callback per render pass, after pose writers.

`useSurfaceRefresh(handle?)` returns a function that requests a capture of mounted HTML parts. It creates no readiness or presentation evidence. Public exports, types, examples, docs and the tracked skill change together.

<a id="45"></a>

## #45 — Retained content keeps React ownership and clips like the page

A Surface placed through a page target sits in a wrapper that React owns and never moves. The element that moves is the wrapper's only child, with the same tag. React inserts, reorders and removes the wrapper. The moving element returns to its wrapper before React removes an old parent, so a detach and attach in one commit keeps focus and local state. Native server HTML and hydration stay intact.

Each capture reader owns its own frame subscription, so removing one reader cannot remove another's wakeup. A color-writing pass records its paint for anchors before the density check for initial presentation, so anchors follow a resize within 1 CSS px. Page-owned preparation clips its capture to the page's overflow ancestors. Rectangular clips intersect per axis, and rounded edges use a convex polygon with a chord error of 0.1 device px. `probe:api-regressions` holds mean channel error ≤ 0.5 against the same native page.

<a id="70"></a>

## #70 — No receipt for a frame that could not be drawn

A draw that shows nothing issues no draw or presentation receipt. `FrameSurface` and `Surface.Mesh` withhold receipts when the geometry's index or position count and draw range leave nothing to draw.

`SurfaceCanvas` requests the adapter's `maxTextureDimension2D` for its WebGPU device and records `MAX_TEXTURE_SIZE` on the WebGL fallback. `FrameSurface` neither uploads nor issues receipts for a source over that limit, and reports it once in development. DOM captures stop at `MAX_TEXTURE_EDGE` (#21).

`FrameSurface` replaces a tainted source canvas with a blank stand-in. It checks when the runtime is created and at the first publish after each allocation, because a check on every publish costs a readback. `Surface` needs no origin check, because neither capture engine taints its canvas (platform.md #34).

## #82 — `<Loading>` reports when a scene is complete, and time is only a notice

`<Loading onLoaded>` calls `onLoaded` once, from a page animation frame, when every entry inside it is complete. The entries are each `Surface`, `SceneSurface` and `SurfaceCanvas`, each `useLoadingWait` or `LoadingPending`, and each nested `<Loading>` that is not `independent`. A Surface is complete when it is shown on the scene or has settled on its page presentation. A canvas is complete when it has drawn a frame that held nothing back (#81). The boundary finishes only when two checks one frame apart agree and nothing joined, left or changed between them, which catches a wait added by passive effects (#57). An app wait set to an `Error` holds the boundary until the wait changes. `useLoadingStatus` reads the nearest boundary's entries.

Time never finishes a load. A boundary past `late.afterMs` of frame or visible real time calls `late.onLate` once, after nested notices (loading D3), and keeps waiting; the app decides what a late load shows. The library has no Suspense integration and no timer.

`<Surface loading="lazy">` prepares its scene presentation only once its page presentation comes within half a viewport of the viewport. Until then its entry is `deferred` and does not hold the boundary, as a lazy image does not hold the page's `load`. The default, `eager`, prepares at mount.

The page presentation is the first frame and stays until the lift. A finish can carry a `pageLook`: CSS background-image layers and a box-shadow that Munari writes as `--munari-body-image` and `--munari-body-shadow` on the page copy, and as `none` in the capture. A `SceneSurface` has no page presentation (#43), so the app places its own placeholder until the boundary loads. Plans and measurements: [docs/loading/](../loading/README.md).

Not yet built from [the loading spec](../loading-spec.md): the capture and `FrameSurface` entries, the `CaptureStatus` rename, the renderer-status fallback reason, and `gate:loading`.

<a id="86"></a>

## #86 — The `/gpu` SurfaceCanvas draws a window of the page, and Surfaces near it stay resident

A `/gpu` `SurfaceCanvas` that wraps scrolling content sizes its canvas to the viewport plus `overscan` on each side, 320 CSS px by default (`DEFAULT_OVERSCAN_PX`, `overscan.ts`). The canvas is absolutely positioned inside the scrolling wrapper and moves with `translate3d`, so it scrolls with the page in the same compositor layer. It moves to a new anchor once the viewport comes within half the overscan of its edge, at most 160 px (`scrollWindow.ts`). A `position: fixed` canvas instead trails native scrolling: gate:gpu-scroll-sync measures 66 px of lag for it, against 0 px for the windowed canvas (m2, Chrome 159, 2026-11-30).

See [lighting during scroll](renderer.md#79).

Each Surface is resident, holding its GPU resources, while its box is within `wake = max(2 × overscan, 640)` px of the viewport. It gives them up only beyond `keep = wake + max(overscan, 320)` px. The defaults are 640 and 960 px. The gap between the bands stops a reversing scroll from freeing and rebuilding the same Surfaces. A negative `overscan` turns windowing and residency off. A box with no size counts as near, so a Surface in a hidden container stays resident. `proximity.ts` watches the bands with two IntersectionObservers once the engine loads. Before that, `host.ts` answers with `isElementNearViewport`, which compares the box with the viewport alone. It ignores clipping by scrollers, so it can wake a Surface early but never late.

The bands also widen the scrollers between the Surface and the viewport, through IntersectionObserver `scrollMargin`. One and two nested vertical scrollers were measured; horizontal scrollers were not. `rootMargin` widens only the viewport, so a Surface inside an `overflow: auto` scroller woke only once it was visible: 56 frames showed bare page HTML and a reversal made 6 residency changes. With `scrollMargin` both counts are 0. `scrollMargin` also widens the document's own scroll area, so passing both options doubled the band to 1280 px (Chrome 159, m2, 2026-11-30). A browser without `scrollMargin` gets `rootMargin`, and nested scrollers still wake late there.

An offscreen Surface releases its capture even when a control inside it has focus. Chromium can scroll an ancestor to reveal the control during `moveBefore`. For a move carrying focus, the binding restores any destination scroll offsets that changed during that call. An auto-sized page slot keeps its dimensions until the original content is back. The [mobile touch probe](../../instruments/gpu-mobile-touch/README.md) checks scroll direction, retained focus, and return to the page during eviction. Video URLs in the authored HTML control media downloads. Compare first scene presentation and the first visible video frames when choosing a preload distance.

No measurement backs 320, 640, 160 or the 320 px gap. They shipped in 0.6.2 (commit 4b993f0) with no measurement of these values. gate:gpu-scroll-sync shows only that the defaults work on its fixture: 24 rows 176 px apart in a 1280 × 800 viewport, scrolled by 22 wheel steps of 110 px. There 9 of 24 Surfaces are resident at load, no frame shows bare page HTML, and a 240 px reversal frees nothing, both in a scrolling page and in a nested scroller. It does not show that smaller bands would fail, or that these hold for larger rows, faster scrolling or slower devices.

<a id="87"></a>

## #87 — A SurfaceCanvas draws only when something asks for a frame

`SurfaceCanvas` defaults `frameloop` to `'demand'`, so an idle canvas draws no frames. Under R3F's `'always'` it drew on every display refresh. Idle Knobs spent 904 GPU ms per second, Glass 585, Workspace 187 and Optics 45 (m2, headless Chrome 159, 1440 × 900 at ratio 2, 2026-11-27). Under `'demand'` the canvases with nothing animating drew 0 frames.

Every package path that changes what the canvas shows asks for its own frame. These are captures, Surface motion, lights, resizes, handoffs, `FocusScene`'s camera move, and `use1DOF`'s drag and spring. `useCarriedMotion` runs outside every canvas and cannot tell which canvas reads its sample. The canvas that reads it passes `frameloop="always"` or invalidates from that `useFrame`. R3F's global `invalidate()` is not an option: it throws on a root that has no renderer yet.

An author's `useFrame` animation calls `invalidate()` while it moves and clamps `delta` to at most 1/30 s. The first frame after a pause carries the whole pause as `delta`, and a canvas on `'always'` gets such a frame after a tab switch. In `packages/`, `apps/lab` and `registry/` the `r3f/require-delta-cap` lint rule requires every read of the delta to sit inside `Math.min(delta, cap)`, with the cap written as a number or a `const` in the same file. A helper that such an animation calls to integrate motion takes the capped value from its caller and does not cap again. A scene whose ambient motion never ends rests it with a rest clock (#88), or passes `frameloop="always"` to draw on every refresh. The /gpu `SurfaceCanvas` already defaulted to `'demand'` and is unchanged.

A work claim, such as a capture, still switches the canvas to `'always'` until the last claim ends. R3F's `setFrameloop` restarts its clock, so `settleFrameloop` keeps the elapsed time across the switch. Without that, every capture on a demand canvas would reset `clock.elapsedTime` and jump time-driven shaders back to 0.

`gate:idle-zero` mounts twelve Surfaces on a `SurfaceCanvas` that sets no `frameloop`. It requires 0 frames in a 3 s idle window, at least one frame for a DOM change inside a Surface, and at least one frame at the new size after a resize. The same page with `frameloop="always"` must draw in the idle window, or the count measures nothing. It counts R3F frames, not GPU time.

## #88 — Ambient motion rests after a pause without input

`createRestClock(options)` gives a scene a clock for its ambient motion, the motion that plays while nobody uses the page, such as a drift or an orbit. The clock's rate is 1 while someone uses the page. `restAfter` ms after the last input it falls linearly to 0 over `fadeOut` ms. The next input raises it to 1 over `fadeIn` ms. The clock's time is the exact integral of that rate, so the motion slows to a stop and picks up from where it stopped. A fade of 0 stops or resumes on the next frame, and `restAfter: Infinity` never rests. Under `prefers-reduced-motion` the rate stays 0 unless the app passes `reducedMotion: 'play'`.

The defaults are `restAfter` 5000, `fadeOut` 1000, `fadeIn` 300 and `reducedMotion` `'rest'`. The delay and the fade-out come from the Knobs trial, which showed a one-second fade beside an immediate stop. The 300 ms fade-in is unmeasured.

`useRestClock(clock)`, called inside a `SurfaceCanvas`, holds one of the canvas's work claims (#87) from an input until the rate reaches 0. The canvas draws every frame in that window and on demand after it. Releasing the claim draws one last frame, which shows the rest pose. The window follows input under reduced motion too, so input animations still draw.

Input is a trusted `pointerdown`, `pointermove`, `pointerup`, `pointercancel`, `wheel` or `keydown` on the window. Synthetic events do not count, so a page cannot keep itself awake. A pressed pointer keeps the clock from resting until it is released. A blur or a hidden page clears pressed pointers, because a release outside the window sends no `pointerup`. `scroll` and `focusin` are not input, because script and smooth scrolling cause them without a user; a user's scroll arrives with wheel, pointer or key input. `wake()` counts as input for activity no event reports, such as audio or arriving data. The clock listens only while it has a subscriber or a canvas, and `wake()` without one does nothing. A clock nobody uses stays at time 0 and adds no listeners.

Only ambient motion reads the clock. An animation that answers input, such as a ripple or a press, keeps wall time, and asks for its own frames if it can outlast the window.

The clock belongs to the scene, not to the canvas. Knobs' drift moves page DOM and canvas lights from one handle, and the lab's room stage shares one canvas among three scenes. A canvas prop would need a canvas lookup from page DOM for the first and a per-scene switch for the second. An app that switches `frameloop` itself overrides the developer's own mode, while a work claim composes with every other claim. A page that does not import the clock pays nothing for it.

Knobs at rest cost 936, 1005 and 1054 GPU ms/s with `frameloop="always"`, and 0 in three rounds once its drift followed the clock. A Glass conversion measured the same way went from 705–748 to 0. Most of the cost came with the moving drift, not the frame rate. With the drift resting but every frame drawn (the probe's `all-always` mode), Knobs cost 160 to 184 GPU ms/s at 64 queue submits a second; with the drift moving it made about 425 submits a second. The page still ran 120 to 180 animation-frame callbacks a second at rest. These numbers come from `npm run probe:idle-render` in cost mode: m2, headless Chrome 159, 1440 × 900 at ratio 2, 5 s measured 8 s after load, 2026-12-03. The rest timer fires once, when the rate reaches 0. A timer that re-armed itself at 0 ms after rest kept Knobs' main thread busy for 26 to 30 ms of tasks a second and Glass's for 31 to 33. Firing once took them to 14 to 18 and 13 to 15, against 1.4 to 1.6 for about:blank (`probe:idle-render` cost mode, authored, three rounds each, before and after measured in separate runs, m2, 2026-12-03). `restClock.test.ts` checks the integral, the window's edges, a held pointer, synthetic input, reduced motion, listening, and that no timer runs at rest. A subscriber hears only changes after it subscribes, and reads `active()` for where it starts. No browser gate counts rest frames yet.