# Decisions: when a SurfaceCanvas draws

Rules for which part of the page a `SurfaceCanvas` draws, when it renders a frame, and when ambient motion rests. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="86"></a>

## #86 — The `/gpu` SurfaceCanvas draws a window of the page, and Surfaces near it stay resident

A `/gpu` `SurfaceCanvas` that wraps scrolling content covers the viewport plus `overscan` on each side, 320 CSS px by default. It is absolutely positioned inside the scrolling wrapper, so it scrolls with the page, and a scroll needs no draw of a card on the page's plane (#153). It moves to a new anchor once the viewport comes within half the overscan of its edge, at most 160 px. A `position: fixed` canvas was rejected, because it trailed native scrolling by 66 px in `gate:gpu-scroll-sync`.

A Surface holds its GPU resources from `wake = max(2 × overscan, 640)` px of the viewport, and gives them up beyond `wake + max(overscan, 320)` px. The gap stops a reversing scroll from freeing and rebuilding the same Surfaces. A negative `overscan` turns both the window and residency off. A box with no size counts as near.

SnapDOM makes each picture on the main thread, so a scroll that woke a Surface also stopped the page for 15 to 30 ms. With that engine the canvas wakes further Surfaces while the page rests, nearest first, one at a time. It keeps a Surface that scrolls past the band. The page boxes of all awake Surfaces, on every canvas of the page, together cover no more than the window's width by its height plus the band on both sides. Beyond that the farthest sleep first. A Surface that has lifted rests past the band: it runs no `onFrame`, draws nothing, and asks for no frame. The scroll that brings it back draws it. If its content changes there, it takes one picture, sleeps, and stays asleep until it enters the band again. One that holds a `<video>` always sleeps past the band, because a playing video asks for frames. HTML-in-canvas keeps the plain band, because Chrome would go on painting content that moves far from the window.

On the lab's Materials page, three scrolls of 1,800 px, down, up and down, took 70 pictures before and 12 after. Frames longer than 18 ms fell from 4 to 9 a run to 0 to 3 (headless WebKit 27.2, 390 by 664 px at 3x, M5, 4 runs each, 2026-12-29). GPU memory at rest rose from 228 to 252 MB there, and from 441 to 448 MB at 1440 by 900 px at 2x (headless Chrome with snapDOM). At 390 by 664 px a scroll jump of 1,900 px showed every sample in the first frame it drew. Before, the page's own HTML stood in until each sample woke. The limit counts page area, not Surfaces, so a page of many small, sparse cards can keep more of them awake than the band did, and each costs a box read in every drawn frame. That cost is unmeasured.

A wider band was rejected, because it would take the same pictures during the scroll on a longer page, and would raise the memory of a page full of cards.

A Surface the scene has shown keeps its page HTML hidden while it rests. If the browser scrolls it into the window before the page's own code can draw, or a layout change moves it there with no scroll, its place stays empty until the next draw. With `frameloop="manual"` that is the next step. Within the band the first could already happen.

`residentAhead.test.ts`, `proximity.test.ts`, `surfaceRest.test.ts` and `drawnPlaces.test.ts` check this.

The default distances are not measured choices. `gate:gpu-scroll-sync` shows only that they work on its fixture.

The bands widen nested scrollers through IntersectionObserver `scrollMargin`. `rootMargin` widens only the viewport, so where `scrollMargin` is missing, a Surface in a nested scroller wakes late. Passing both doubles the band. Horizontal nested scrollers are unmeasured.

An offscreen Surface releases its capture even when a control inside it has focus. The browser can scroll to reveal a focused control as it moves, so the binding restores the scroll offsets.

<a id="151"></a>

## #151 — On `/gpu`, the camera stands over the window, not over the canvas

A `/gpu` camera stands over the middle of the browser window, on each axis where the canvas's page box is longer than the window. At either end of that box it stops half a window from the end. Where the box fits in the window, the camera stands over the box's own middle. The two rules agree for a box exactly as long as the window. The camera's distance does not change, and a card on the page's plane draws the same from every place.

The camera stood over the middle of the canvas before. A canvas on a long page moves to a new anchor about every 160 px of scroll (#86), and the camera moved with it. A card raised 60 px then jumped about 5 px. A reflection on Lacquer moved 8.7 px in one 10 px step of scroll, and moves 2.1 px now (M5, headless Chrome at device scale 2, 2026-12-27). A camera fixed over the page box would never move, but on a 5,000 px page a card raised 30 px near the top would stand 38 px from its place (calculated).

- `getCanvasViewport` and `ctx.viewport` say where the camera stands: `cameraX` and `cameraY`, in CSS px from the canvas's center, y up. `screenToPlane`, `planeToScreen` and `carryToPlane` need both (#121). On three.js both are 0.
- A card off the page's plane, or one whose material reflects, looks different after a scroll, so the canvas redraws. Until that draw, the canvas shows what the last draw's camera saw. The pointer, `getCanvasViewport` and `ctx.viewport` all use that camera until then.
- A shader finds the camera in the frame's `cameraPos`, in the space of `worldPos`. `munari compile` records whether a shader reads it (`readsCameraPosition`). One that does not causes no redraw on a card that stays on the page's plane.
- A material compiled before this rule took the camera to stand at x 0, y 0, and would reflect from the wrong place. The runtime refuses it, its Surface stays on the page, and the error names the material and says to run `munari compile` again. Measuring `worldPos` from the camera would have needed no new compile. It was rejected, because a custom material may compare `worldPos` with a place in the scene, and that place would then move with the scroll without any error.

`canvasCamera.test.ts`, `camera.test.ts`, `frameLighting.test.ts`, `surfacePixelSnap.test.ts` and `manifest.test.ts` check this.

<a id="153"></a>

## #153 — When a scroll draws

Each `SurfaceCanvas` has one scroll listener, and both bindings follow one rule:

- A canvas with no Surface draws for no scroll.
- A scroll of the page, or of a box around or over the canvas, can change what the canvas shows. A box beside it cannot.
- After such a scroll the canvas draws when a card's page box moved against it, or when its scene can depend on where the canvas or its content stands. App code that runs in each frame counts as depending on it, and so does a light, which stands at a fixed place in the window. On `/gpu` a card off the page's plane and a reflection count too (#151, #79).
- A `Surface.View` draws when its picture on the canvas changed since the last frame. That includes the moment it enters or leaves the window, because a view outside it presents nothing (#152).
- A canvas outside the window draws for no scroll. It draws once when it comes into the window.
- However many scroll events arrive, the canvas draws at most once in a page frame.
- On `/gpu`, a canvas that every frame of a scroll redraws draws only a band of itself in those frames: the window, 96 px behind the scroll, and 96 px plus four frames of the scroll's travel ahead. It clears the rest, so another frame follows it, and the first frame that finds the canvas still draws all of it. A frame that can put a Surface in its page copy's place draws all of it too (#111). A stepped or `manual` canvas always draws all of it, because no frame has to follow. So does a page that is zoomed by a pinch, because the part it shows is not the window's box.

The band exists because a phone's overscan (#86) is as large as its window. On the lab's Materials page at 390 by 664 px and device scale 3, a frame of a 3 px scroll took 7.0 ms of GPU time at the median, and 5.1 to 5.4 ms with the band (M2, headless Chrome, 2026-12-29). A faster scroll saves less: the band is 67 % of that canvas at 3 px a frame, and 78 % at 40 px. In the window, both draw the same pixels. The 96 px and the four frames are chosen, not measured on a phone. A page that stalls for longer than the band covers shows a blank edge sooner than the full overscan would.

An `onFrame` counts even when it only animates. `/gpu` used to watch what an `onFrame` read from its `ctx`, and drew only for one that read its place. It could not see app code that read a scroll offset or a client rect itself: cards placed by a scrolling box inside a large canvas stood 100 px behind it. One rule that is always right was chosen over the frames it costs.

On three.js, R3F keeps every frame callback of a canvas in one list. The library marks its own with `libraryFrame`, so any other callback is the app's. Counting the library's callbacks was rejected, because a dozen modules add one and a wrong count would stop an app's draws in silence. The mark fails the other way: a library callback without one draws too often, which the gate sees. `useSurfaceBeforeRender` adds an unmarked callback, so its canvas counts as one that runs app code. A `viewport()` read counts when the canvas moves, as a light does. Code that R3F does not list, such as `onBeforeRender`, calls `invalidate()` itself (#87).

A canvas that skips its draw still moves the live HTML it holds under the pointer. That HTML is fixed to the window, so it would otherwise take presses where the canvas used to stand.

R3F measures its canvas 50 ms after a window scroll ends, and draws once then, even outside the window. A scene can read that measurement as `size.left` and `size.top`, so the frame stays.

A scrolled frame that draws costs 2.5 ms of main-thread time on the lab's Slider scene, whose `onFrame` only animates. The same scroll with that canvas outside the window costs 0.4 ms a frame (M5, headless Chrome, median of 8 runs of 60 frames, 2026-12-27). GPU time was not measured.

`gate:gpu-scroll-sync` counts the frames of each case on both bindings and takes each part of the rule out once. `canvasScroll.test.ts` and `drawnPlaces.test.ts` check the boxes.

<a id="87"></a>

## #87 — A SurfaceCanvas draws only when something asks for a frame

`frameloop` defaults to `'demand'` on both bindings, so an idle canvas draws nothing. Every package path that changes the picture asks for its own frame.

`useCarriedMotion` cannot, because it runs outside every canvas and does not know which one reads its sample. Give it a rest clock and call `useRestClock` in that canvas (#88), pass `frameloop="always"`, or invalidate from that canvas's `useFrame`. R3F's global `invalidate()` is not an option, because it throws on a root that has no renderer yet.

An author's animation calls `invalidate()` while it moves and steps by `useCanvasFrame`'s delta (#114). R3F's own `useFrame` delta carries a whole pause, so the `r3f/require-frame-step` lint rule rejects it. An integrator that needs a shorter step than 100 ms substeps.

A work claim, such as a capture, switches the canvas to `'always'` until the last claim ends. R3F's `setFrameloop` restarts its clock, so `settleFrameloop` keeps the elapsed time. Without that, each capture would jump time-driven shaders back to 0.

three's `WebGPURenderer` runs its own animation-frame loop for the renderer's life, and has no public way to stop it. `SurfaceCanvas` takes that step over and runs it once per canvas frame (`rendererFrames.ts`). The seam is private to three: the renderer's `_animation` field and its `start`, `stop`, `getContext` and `setContext`. If a release drops that shape, three's loop keeps running and `gate:idle-zero` fails. three's PR #35778 would replace the seam. TSL `deltaTime` then spans the time since the last drawn frame, including a rest. `/advanced` exports the same step as `takeRendererFrames(renderer)` ([scene content](../scene-content.md)).

`gate:idle-zero` requires no frame and no animation-frame callback at rest, with the faults `three-field` and `three-step`. `probe:idle-render` measures the cost by hand.

<a id="88"></a>

## #88 — Ambient motion rests after a pause without input

`createRestClock(options)` gives a scene a clock for motion that plays while nobody uses the page, such as a drift or an orbit. Its rate is 1 while someone uses the page. `restAfter` ms after the last input it falls to 0 over `fadeOut` ms, and the next input raises it over `fadeIn` ms. The clock's time is the exact integral of the rate, so motion slows to a stop and continues from there.

The defaults are `restAfter` 5000, `fadeOut` 1000, `fadeIn` 300, `reducedMotion: 'rest'` and `start: 'play'`. `fadeIn` is unmeasured. Under `prefers-reduced-motion` the rate stays 0 unless the app passes `reducedMotion: 'play'`. The lab's site bar uses `start: 'rest'`, because its wordmark otherwise added over a second of main-thread work to a demo's first 6 s.

`useRestClock(clock)`, inside a `SurfaceCanvas`, holds a work claim (#87) from an input until the rate reaches 0, then draws one last frame. `/gpu` exports its own, so a `/gpu` page rests without loading three.

Input is a trusted pointer, `wheel` or `keydown` event on the window. Synthetic events do not count, so a page cannot keep itself awake. Neither do `scroll` and `focusin`, which script can cause. A held pointer keeps the clock awake until it is released, by the rules in [lost-release.md](lost-release.md). `wake()` counts as input for activity with no event, such as audio.

Only ambient motion reads the clock. An animation that answers input keeps wall time and asks for its own frames. `useCarriedMotion(program, apply, { clock })` runs a carried motion (#30) on it.

The clock belongs to the scene, not the canvas, because one clock can move page DOM and canvas lights together, and one canvas can serve several scenes. An app that switches `frameloop` itself overrides the developer's mode, while a claim composes with other claims. No timer runs at rest: one that re-armed itself kept the main thread busy.

`restClock.test.ts`, `useRestClock.test.tsx` and `gate:stress-page` check this.

<a id="127"></a>

## #127 — A work claim that ends inside a frame asks for no further frame

On `/gpu`, a claim taken or ended before the frame submits its draws asks for nothing, because that frame already draws the new state. A claim that ends after the submit, or outside a frame, asks for one. While any claim remains, each frame schedules the next.

The capture wait of a lifting Surface drawn nowhere (#65) reads the frame's clock. With the wall clock it could end between two steps of one frame and leave the Surface lifting with no frame asked for.

`gate:gpu-scroll-sync` fails when a scroll of plain Surfaces draws more than 2 frames in all, counted from before the scroll until the canvas settles.
