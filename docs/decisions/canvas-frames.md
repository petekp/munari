# Decisions: When a SurfaceCanvas draws

Rules for which part of the page a `SurfaceCanvas` draws, when it renders a frame, and when ambient motion rests. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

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

An author's frame animation calls `invalidate()` while it moves and steps by `useCanvasFrame`'s delta, the frame step of #114. R3F's own `useFrame` delta carries a whole pause, and capping it at 1/30 s ran motion slow below 30 frames a second. In `packages/`, `apps/lab` and `registry/` the `r3f/require-frame-step` lint rule rejects every read of a `useFrame` delta. A helper that integrates motion takes the step from its caller and substeps where its integrator needs a shorter step than 100 ms. A scene whose ambient motion never ends rests it with a rest clock (#88), or passes `frameloop="always"` to draw on every refresh. The /gpu `SurfaceCanvas` already defaulted to `'demand'` and is unchanged.

A work claim, such as a capture, still switches the canvas to `'always'` until the last claim ends. R3F's `setFrameloop` restarts its clock, so `settleFrameloop` keeps the elapsed time across the switch. Without that, every capture on a demand canvas would reset `clock.elapsedTime` and jump time-driven shaders back to 0.

`gate:idle-zero` mounts twelve Surfaces on a `SurfaceCanvas` that sets no `frameloop`. It requires 0 frames in a 3 s idle window, at least one frame for a DOM change inside a Surface, and at least one frame at the new size after a resize. The same page with `frameloop="always"` must draw in the idle window, or the count measures nothing. It counts R3F frames, not GPU time.

<a id="88"></a>

## #88 — Ambient motion rests after a pause without input

`createRestClock(options)` gives a scene a clock for its ambient motion, the motion that plays while nobody uses the page, such as a drift or an orbit. The clock's rate is 1 while someone uses the page. `restAfter` ms after the last input it falls linearly to 0 over `fadeOut` ms. The next input raises it to 1 over `fadeIn` ms. The clock's time is the exact integral of that rate, so the motion slows to a stop and picks up from where it stopped. A fade of 0 stops or resumes on the next frame, and `restAfter: Infinity` never rests. Under `prefers-reduced-motion` the rate stays 0 unless the app passes `reducedMotion: 'play'`.

The defaults are `restAfter` 5000, `fadeOut` 1000, `fadeIn` 300 and `reducedMotion` `'rest'`. The delay and the fade-out come from the Knobs trial, which showed a one-second fade beside an immediate stop. The 300 ms fade-in is unmeasured.

`useRestClock(clock)`, called inside a `SurfaceCanvas`, holds one of the canvas's work claims (#87) from an input until the rate reaches 0. The canvas draws every frame in that window and on demand after it. Releasing the claim draws one last frame, which shows the rest pose. The window follows input under reduced motion too, so input animations still draw.

Input is a trusted `pointerdown`, `pointermove`, `pointerup`, `pointercancel`, `wheel` or `keydown` on the window. Synthetic events do not count, so a page cannot keep itself awake. A pressed pointer keeps the clock from resting until it is released. A blur or a hidden page clears pressed pointers, because a release outside the window sends no `pointerup`. `scroll` and `focusin` are not input, because script and smooth scrolling cause them without a user; a user's scroll arrives with wheel, pointer or key input. `wake()` counts as input for activity no event reports, such as audio or arriving data. The clock listens only while it has a subscriber or a canvas, and `wake()` without one does nothing. A clock nobody uses stays at time 0 and adds no listeners.

Only ambient motion reads the clock. An animation that answers input, such as a ripple or a press, keeps wall time, and asks for its own frames if it can outlast the window.

The clock belongs to the scene, not to the canvas. Knobs' drift moves page DOM and canvas lights from one handle, and the lab's room stage shares one canvas among three scenes. A canvas prop would need a canvas lookup from page DOM for the first and a per-scene switch for the second. An app that switches `frameloop` itself overrides the developer's own mode, while a work claim composes with every other claim. A page that does not import the clock pays nothing for it.

Knobs at rest cost 936, 1005 and 1054 GPU ms/s with `frameloop="always"`, and 0 in three rounds once its drift followed the clock. A Glass conversion measured the same way went from 705–748 to 0. Most of the cost came with the moving drift, not the frame rate. With the drift resting but every frame drawn (the probe's `all-always` mode), Knobs cost 160 to 184 GPU ms/s at 64 queue submits a second; with the drift moving it made about 425 submits a second. The page still ran 120 to 180 animation-frame callbacks a second at rest. These numbers come from `npm run probe:idle-render` in cost mode: m2, headless Chrome 159, 1440 × 900 at ratio 2, 5 s measured 8 s after load, 2026-12-03. The rest timer fires once, when the rate reaches 0. A timer that re-armed itself at 0 ms after rest kept Knobs' main thread busy for 26 to 30 ms of tasks a second and Glass's for 31 to 33. Firing once took them to 14 to 18 and 13 to 15, against 1.4 to 1.6 for about:blank (`probe:idle-render` cost mode, authored, three rounds each, before and after measured in separate runs, m2, 2026-12-03). `restClock.test.ts` checks the integral, the window's edges, a held pointer, synthetic input, reduced motion, listening, and that no timer runs at rest. A subscriber hears only changes after it subscribes, and reads `active()` for where it starts. No browser gate counts rest frames yet.

<a id="126"></a>

## #126 — Removing a Surface redraws the canvas before the next paint

A Surface that unmounts changes the page at once, in the React commit: an ElementSurface's element shows again, and a Surface's content leaves the document. The `/gpu` canvas used to drop the Surface's card only at its next animation frame. When the commit came after that frame's draw, the next paint showed the page and the scene out of step for one frame: the element beside its card, or a card for content the page had removed. A timer, a network response or a Surface's own `onFrame` can each start such a commit.

The host's unregister now asks `SurfaceCanvas` to draw in a microtask, which runs before that paint. Several Surfaces removed in one task share one draw. A `frameloop="manual"` canvas draws when its author steps it.

This draw may queue a third frame of GPU work, one past the limit of #116. The draw comes right after a frame's draw, so on a slow GPU two frames are usually still queued. Holding it to the limit left the defect in place there: CI run 49043959865 (SwiftShader) failed the check below with "draws 10 -> 10". The extra frame is bounded: a removal finds three frames queued only when the GPU is more than two frames behind, and then the draw waits for the next frame like any other.

On a demand canvas, the early draw replaces the frame the unregister would have asked for, so the canvas draws the same number of frames. A canvas with `frameloop="always"` draws one extra frame per task that removes Surfaces.

`gate:gpu` removes a lifted Surface from its own `onFrame`, after the draw, on both engines. It requires the content to be gone from the document and the canvas to draw again before the next paint. It counts draws, not composited pixels.

An ElementSurface pointed at another element, or at none, takes the same path. It starts a new Surface for each element, so the change unmounts the old element's Surface: its hold gives that element back in the React commit, and the unregister draws before the paint. `gate:gpu`'s `element swap` and `element unset` cases (`elementSurfaceChangeCheck.mjs`) make each change after a frame's draw, on both engines at DPR 1 and 2. Each requires the element to be given back and the canvas to draw before the next paint. The served fault `element-kept` keeps one Surface across elements and fails the swap cases. `unregister-undrawn` leaves the unregister on the next frame and fails the swap and unset cases.

The root binding had the same defect. Its `Surface.Mesh` asked R3F for a frame when it unmounted, and that frame drew at the next animation frame. A recording of the lift-cover root fixture showed the removed card for one frame over the page without it, 3 of 3 times on each capture engine (Chrome 159, m2, 2026-12-12). A removal in a later task showed it in no frame. `Surface.Mesh` now renders its canvas's scene once in a microtask when its mesh leaves the scene, as it unmounts or loses its texture. Meshes removed in one task share that render. The render runs no frame callbacks, so no clock or animation advances, and R3F's pending frames stay as they were. Like the `/gpu` draw, it may queue one frame past the limit of frames in flight (#116), for the same reason; both bindings take the limit and this allowance from core's `transfer/framesInFlight.ts`. A root with three frames queued, or one whose frame callbacks render it themselves, asks for its next frame instead. A held, stopped or `frameloop="never"` root draws when it is next stepped. Every canvas draws one extra frame per task that removes meshes. With the render, the same recording showed the card in no frame, 3 of 3 times on each engine.

Running a whole R3F frame there with `advance` was rejected. An `invalidate()` from a frame callback inside `advance` asks for 1 frame where R3F's own loop asks for 2, and `advance` then uses it up, so a demand canvas could stop mid-animation. It also bypassed the in-flight limit.

`FrameSurface` takes the same draw when it unmounts, because its caller may show the content it stood for in the same commit. Before, it asked for its next frame.

probe:lift-cover's root fixture removes a lifted Surface in a microtask after a draw, and with `?frame=1` a FrameSurface. It fails when the scene draws no frame before the next frame begins. On m2 (Chrome 159, `STRICT_CAPABILITY=1`, 2026-12-13) the scene drew once before the next frame after each removal. The served fault `root-removal-unseen` drew 0 times after the card's removal, and `root-frame-removal-unseen` 0 times after the FrameSurface's; each left the other removal's draw in place. Like `gate:gpu`, it counts draws, because the recorder that saw the stale frame needs chrome-headless-shell on Linux.

<a id="127"></a>

## #127 — A work claim that ends inside a frame asks for no further frame

A `/gpu` work claim keeps a demand canvas drawing (#87). Taking or ending one asked for a frame. When that happened while a frame was being built, before its draws went to the GPU, the frame being built already drew the state the change left, so the frame asked for drew nothing new. A plain Surface drew 3 frames after a scroll ended, where its paint and its trailing upload (#60) need 2 (gate:gpu-scroll-sync, Chrome 159, m2, 2026-12-12). Each crossing that settled and each `onFrame` that stopped drew the same extra frame.

A claim taken or ended before the frame submits its draws now asks for nothing. After each frame, `SurfaceCanvas` schedules the next while any claim remains. A claim that ends after the submit, such as in a draw's receipt or the hover sync, or outside a frame, still asks for a frame.

A lifting Surface drawn nowhere in the scene ends its claim when the capture wait ends (#65). That check reads the frame's clock, the one the frame's crossing step read. With the wall clock, the wait could end between the step and the check, and the Surface would stay lifting with no frame asked for.

gate:gpu-scroll-sync fails when a scroll of plain Surfaces draws more than 2 frames.
