# Decisions: handoffs between page and canvas

Rules for moving content between the page and the scene: the phases of the trip, what each side draws and shows, and the evidence a handoff waits for. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="27"></a>

## #27 — A handoff never doubles or drops translucent pixels

If both sides show the same translucent layer in one composited frame, the layer darkens. If neither does, it disappears. So exactly one side shows each translucent layer, and the swap happens inside one renderer turn, where the browser cannot composite between the two writes. Showing the new side before hiding the old one is safe only for opaque pixels.

`gate:genie-shadow` measures the strip beside a Genie sheet in both directions, and fails on a luma change above 6.

<a id="28"></a>

## #28 — The crossing is a four-phase law in core

A crossing is one move of content between the page and a canvas. A pure reducer in core runs it through `page → lifting → gl → landing`. The page lets go when the canvas has drawn a capture taken after the lift, and every incoming presenter has its presentation receipt (#25, #65). A request that arrives during a crossing reverses it and never skips a phase. The binding advances the reducer once per rendered frame and publishes each swap as one React commit.

A landing with a driver ends one frame after the driver answers zero or less, so the canvas first draws a frame at exactly zero. Handing over on the answer's own frame left the last canvas frame up to one step short of the pose the page takes over.

A source never exists without its content: `surfaceSourceHost.tsx` fills the capture container in the commit that arms capture, because an empty container issues receipts for a blank card.

A replaced source draws the last upload of the source it replaced until its own first upload, when both captured the same element (`surfaceLeftPicture.ts`). That picture earns no receipt. Without it, a Surface switched back to a handle already in the scene drew a blank card for one frame.

`crossing.test.ts` checks the phases.

<a id="29"></a>

## #29 — One side is seen in every phase, and more than one may draw

`crossingDraws(phase)` says who must draw. During `lifting` both sides do, because the canvas earns its receipts then. `crossingPresentation(phase)` says who may be seen, and exactly one side is composited in every phase. Visibility changes only at the two swaps.

Tie a canvas's visibility to this law, never to mount. An unmounted canvas cannot draw, while an uncomposited one can. A canvas composited too early covers a page element that is still moving.

<a id="30"></a>

## #30 — Carried motion runs through a crossing

Motion whose source of truth lives outside both renderers keeps running through a crossing. `createMotionCarrier` gives it one clock, one program and one evaluation per frame for any number of readers. Sampling never advances time, so the page's style write and the mesh's transform read the same value in the same frame.

`useCarriedMotion` owns the frame driver and the page-side writer. Given a rest clock, it runs on that clock's time and stops while the clock rests (#88). The mesh reads `sample()` at full value, never scaled by the lift's progress. Carried motion runs on the main thread, so a scene declares each one.

`motionCarrier.test.ts` checks the carrier.

<a id="31"></a>

## #31 — Hold, handoff and lift are the words, and a transition is a function of progress

A renderer holds the pixels. A handoff moves the hold, at the two swaps. The trip from page to scene and back is a lift, with the phases `page`, `lifting`, `gl` and `landing`.

A scene scripts a transition as pure functions of the lift's progress, never as timelines. The handle has `progress.between(start, end)`, a clamped linear window, and `progress.pulse(start, end)`, a bell over the same window for effects that exist only during the lift. Core exports the same functions as `crossingRange` and `crossingCurve`, which take a start and a distance, not an end. Progress is eased, so each effect is zero, with zero velocity, at both swaps (`choreography.test.ts`).

<a id="61"></a>

## #61 — A handoff works without `moveBefore`, and a copy cannot act on the page

A handoff moves the same node between the page and the capture host, so the content keeps its state. `moveRetained` uses `moveBefore` where the browser has it. Elsewhere it saves focus, a text control's selection and every scroll offset, reparents with `insertBefore`, and restores them. Either move collapses a document selection inside the node, so both paths put it back. Without `moveBefore` a running CSS animation restarts.

A source disposed while it holds the live node, as when a Surface switches handles, first returns the node to the page, because an element removed from the document loses focus and selection.

Both bindings use `copyKindOf` to decide which content a copy can hold. A copy refuses:

- `iframe`, `object` and `embed`, whose clone loads its document again;
- `audio`, whose clone plays again;
- a custom element, whose clone runs its constructor again;
- an element with an open shadow tree, which a clone drops unless the tree is clonable, or with a closed one made clonable, whose handlers cannot be stripped;
- `body` and `frameset`, and an `svg` with an `onabort`, `onerror`, `onresize`, `onscroll` or `onunload` attribute, because their clones set the live window's handlers;
- an element made in another window, which this window's checks cannot read;
- `video` on the root binding. `/gpu` uses a prepared frame instead.

Element capture keeps its own list, `elementCaptureRefusal`.

A copy loses whatever acts on the whole document. A copied `<style>` or linked sheet keeps only its implicitly scoped `@scope` rules, without rules that define a name, such as `@keyframes`. A copied `link`, `base`, `meta` or `script` loses the attributes and text that fetch, resolve, refresh or run.

Every copy strips inline event handlers as each element is cloned, so a handler refuses nothing. On snapDOM one gap remains. snapDOM clones the live node itself and offers no hook per element, so a cached `<img onload>` can run its handler again before Munari strips the clone ([zumerlab/snapdom#621](https://github.com/zumerlab/snapdom/issues/621)).

`domSnapshot.test.ts` checks the copies, `probe:api-regressions` the handle switch and handlers, and `gate:gpu` a selection across a landing and a lift.

<a id="63"></a>

## #63 — Preparation borrows the live node only for a caret or a selection

Preparation runs before a handoff, while the page still shows the content. It normally captures a copy, which `snapshot` keeps equal in markup, field values, checked state, scroll and pseudo-class twins. When focus is inside the live node or a selection intersects it, preparation captures the live node instead and leaves an inert clone to hold its layout. The borrowed node shows its capture through the native input rig.

On Three.js, the page keeps the live selection while the source prepares its first selection paint. The source can return a pending promise from `prepareHostPaint` before the move. HTML-in-canvas waits for the selection color reader up to the text capture budget. An already visible host keeps painting during that wait. Deferring its paint would show the previous copy without the live focus ring or highlight.

A `/gpu` exclusive handoff does not borrow. The scene draws the lifting copy for the one frame in which the live node moves into the capture, so a focus ring shows on that frame only through its `[data-focus-visible]` twin (`style.css`). Borrowing at the lift was tried on the native engine and still lost the ring for a frame.

The copy is inert, so only the live node takes focus, input and a place in the accessibility tree. Without that, keyboard focus reached a control on the copy that had no handler.

Preparation requires the page copy to be visible by computed style, so a scene that hides its own copy never sees the node flash.

`gate:genie-restore-flash`, `probe:api-preparation` and `gate:gpu` check this.

<a id="65"></a>

## #65 — A lift releases the page only onto pixels read after the lift began

When a lift starts, the store asks each part's source for an immediate capture. Each paint carries `read`, the order in which its raster read the DOM, and the lift waits until every part has uploaded a paint read after that request. Replacing one part's source restarts the wait for that part only.

`CURRENT_CAPTURE_WAIT_MS` bounds an ordinary lift's wait at 500 ms, about ten times a usual capture. The wait runs in `performance.now()` time from the lift's first drawn frame (#114). A replacement Three.js renderer must draw fresh content before taking over (#73). The timeout cannot release the page onto pixels lost with the previous renderer.

On `/gpu` the same bound ends the wait for the Surface's shadow module and for the textures its draw samples (#95). After it, the scene draws without the shadow, or with the slot's placeholder, until they arrive. The material's compile, the pad draw (#97), the store upload and part readiness have no bound, because without them the scene would draw nothing or the wrong content.

A finish on a bent plane on `/gpu` reads a direction at each vertex, and the lift waits until every one is worked out. The work takes several frames, because the page still shows the Surface (#79). A Surface with `exclusive={false}` has no page copy, so it appears once they are done. This wait has its own 500 ms, counted from the first drawn frame that lacks a direction, because the shader's compile can use up the other wait. A plane that is resized or bent on every frame starts over each time. When the wait ends, its first draw in the scene works out the rest in one go. One such Surface lifts per frame.

That capture is the lift's last on an engine that rasterizes. When the page lets go, the live content takes the place of its copy, and it looks the same. `swapContent` runs that move, so the source neither takes it for a change nor captures it again. Safari has no `moveBefore` (#61), so the move restarts CSS animations, and those starts ask for no capture either. The source still captures when its last picture misses a change, when there was no copy to replace, or when the content holds focus, a selection or a `<canvas>`, which a copy may not match. A `<canvas>` that the picture leaves out does not count. With snapDOM that is one inside an element with `data-capture="exclude"`. HTML-in-canvas always paints again, because it cannot tell.

In Safari 27.2 (M5, 60 Hz, 2026-12-31), every Genie lift took another capture 34 to 90 ms after take-off, on the main thread and during the flight. Without it, a tap that minimizes a window takes two captures instead of three, and neither runs during the flight.

`crossing.test.ts`, `captureEngines.test.ts`, `contentChanges.test.ts` and `surfaceNormalsLift.test.tsx` check this.

<a id="68"></a>

## #68 — A crossing waits for evidence, not for time

`Surface`, `Surface.Root` and `SceneSurface.Root` take no `timing`. Without a driver, progress is a step on the frame the scene has drawn a capture taken after the lift. A minimum dwell would only hold still content for longer, because #66 pauses motion on the lift's first frame. Motion outside the captured content rides a carrier (#30). A test that needs a longer lift declares a part whose presenter arrives late.

<a id="77"></a>

## #77 — A capture transition applies each update once, behind its cover, within a bound

`useCaptureTransition()` returns a handle whose `start(target, update, options)` runs each update once, in request order. With an effect connected through `useCaptureTransitionEffect`, the update waits until the effect's cover mesh has drawn a capture of the outgoing state to the screen with color (#25). It then runs inside `flushSync`, and a capture of the incoming state may follow. The page keeps the live content throughout.

Each capture request waits at most 1 s, and the outgoing request's bound also covers the cover draw. The first queued request waits at most 1 s for its effect to accept it. When that expires, every running effect ends and every waiting update applies in order. Both bounds are about three times a 320 ms wipe.

The update runs at once with no effect connected, for a target outside the document, or under reduced motion. `reducedMotion: 'play'` ignores reduced motion, and is for a short effect that moves nothing outside the changed content. An update that throws is reported asynchronously and ends only its own run.

`captureTransition.test.ts` checks the queue, and `gate:paired-capture` the cover draw and upload order.

<a id="94"></a>

## #94 — Flight pixel checks match Chrome’s launch scale to the viewport

The Flight pixel checks launch a separate Chrome process for each device scale, 1× and 2×. They set `--force-device-scale-factor` at launch and use the same value in `setViewport`. Check the launch scale before applying the viewport override. A page can report the requested ratio even when Chrome started at a different scale.

Mismatched scales can change background pixels between screenshots of one WebGPU draw. The [crumple check](../../instruments/gpu-flight-handoff/crumple.mjs) compares the captured texture, canvas and screenshot separately. A change at any stage fails the check.

At 2× the screencast can miss page frames. `gate:gpu-flight-handoff` requires a complete recording for each engine and scale. A missing frame can trigger a fresh recording under the existing retry limit. A recorded visual fault fails immediately.
