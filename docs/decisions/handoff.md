# Decisions: handoffs between page and canvas

Rules for moving a renderer hold between the page and the scene: the crossing phases, what each side draws and shows, and the evidence a handoff waits for. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="27"></a>

## #27 — A handoff never doubles or drops translucent pixels

Showing the new presenter before hiding the old one is safe only for opaque pixels. If both presenters show the same translucent layer in one composited frame, the layer darkens; if neither shows it, it disappears. At a handoff exactly one presenter shows each translucent layer, and the swap happens inside one renderer turn, so the browser cannot composite between the two writes. `gate:genie-shadow` measures the strip beside a Genie sheet in both directions and fails on a luma change above 6.

<a id="28"></a>

## #28 — The crossing is a four-phase kernel law

A crossing is one move of content between the page and a canvas (#31 defines hold and lift). It runs through a pure reducer in core: `page → lifting → gl → landing`. The page lets go when the canvas has drawn a capture taken after the lift and every incoming presenter has its presentation receipt (#25, #65, #68). A request that arrives mid-crossing reverses the crossing; it never skips a phase. Someone draws in every phase, which `tests/conformance/transfer/crossing` pins. The binding collects receipts, advances the reducer once per rendered frame, and publishes each swap as one React commit.

A source never exists without its content. `surfaceSourceHost.tsx` creates and fills the capture container in the same commit that arms capture, because an empty container issues receipts for a blank card.

A replaced source cannot paint before the next frame, so it draws the last upload of the source it replaced until its own first upload, when both captured the same element (`surfaceLeftPicture.ts`). That picture earns no receipt. Without it, a Surface switched back to a handle already in the scene drew a blank card for one page frame on both engines.

<a id="29"></a>

## #29 — Presentation is exclusive, and drawing is inclusive

`crossingDraws(phase)` says who must draw, and more than one side may. During `lifting` both sides draw, because the canvas earns its receipts then. `crossingPresentation(phase)` says who may be seen, and exactly one side is composited in every phase. Visibility changes hands only at the two swap edges. A consumer ties canvas visibility to this law, never to mount: an unmounted canvas cannot draw, and an uncomposited canvas still can. A canvas composited early covers a page element that is still moving.

<a id="30"></a>

## #30 — Carried motion crosses mid-flight

Motion whose source of truth lives outside both renderers keeps running through a crossing. `createMotionCarrier` gives it one clock, one program, one evaluation per frame, and any number of readers. Sampling never advances time, so the page style write and the mesh transform read the same value in the same frame. `useCarriedMotion` owns the animation-frame driver and the page-side writer. The mesh reads `sample()` in `useFrame` at full value, never scaled by lift progress. Carried motion runs on the main thread instead of the compositor, so a scene declares each one explicitly. `tests/conformance/transfer/motionCarrier` pins the carrier.

<a id="31"></a>

## #31 — Hold, handoff and lift are the vocabulary, and choreography is a function of progress

A renderer holds the pixels. A handoff moves the hold, at the swap edges. The trip from page to scene and back is a lift, with phases `page`, `lifting`, `gl` and `landing`.

A scene scripts a transition as pure functions of the lift's progress, never as timelines. `crossingRange(progress, from, distance)` is a clamped linear window, shaped like drei's `useScroll().range`. `crossingCurve(progress, from, distance)` is the sine bell over the same window, for effects that exist only mid-lift. The handle exposes both as `range()` and `curve()`. Every window composes with the eased progress, so a choreographed effect is zero, with zero velocity, at both handoff edges. `tests/conformance/transfer/choreography` pins this.

<a id="61"></a>

## #61 — A handoff works without `moveBefore`

A handoff moves the same node between the page and the capture host, so the content keeps its state. `moveRetained` in `retainedMove.ts` uses `moveBefore` where the browser has it. Without it, `moveRetained` saves focus, a text control's selection and every scroll offset, reparents with `insertBefore`, and restores them. Either way of moving collapses a document selection that has an end inside the node, so `moveRetained` holds the selection's anchor and focus on both paths and puts them back after the move. It holds them only when both ends sit inside the moved node. `gate:gpu` checks a backward selection across a land and a lift on HTML-in-canvas and on snapDOM. Input values, canvas pixels, `<details>` state and listeners survive a reparent on their own. A running CSS animation restarts, and snapDOM already freezes compositor-only animation (platform.md #22).

A source that is disposed while it holds the live node, as when a Surface switches handles, first returns the node to the page (`releaseContent` in `surfaceSourceHost.tsx`). Disposal removes the capture host from the document, and a focused element removed with it loses focus and selection. `probe:api-regressions` checks both across a handle switch, on HTML-in-canvas and on snapDOM. The return also clears the holder's `visibility`, `inert` and `aria-hidden`, and the new part's `PageBinding` hides the holder again in the same task. Its `handle-switch` case records every page frame of a switch back to a handle that is already in the scene and fails if one shows the holder or a blank card (#28).

`unsupportedSnapshot` refuses content holding `iframe`, `video`, `audio`, `object` or `embed`, because a reparent reloads them. Surface never requires `moveBefore`.

<a id="63"></a>

## #63 — Preparation borrows the live node only for a caret

Preparation runs before a handoff, while the page still presents. It moves the live node over the page copy only when focus is inside the node or a selection intersects it. The capture then shows the real caret and selection. The borrowed node shows its capture through the native input rig, and an inert clone holds its layout. A host that receives hits always paints on both engines, so preparation substitutes the node fully or not at all. Otherwise the node stays where the author put it, and the capture reads a copy that `snapshot` keeps equal in markup, field values, checked state, scroll and hover, active and focus-visible twins.

A `/gpu` exclusive handoff does not borrow. The scene draws the lifting copy for the one frame in which the live node moves into the capture, so a focus ring on that frame shows only through the `[data-focus-visible]` twin, which `style.css` documents. A ring with no twin lost every dark pixel on that frame (1,304 to 0, `gate:gpu` capture fidelity, 2026-12-04). Borrowing the node at the lift does not remove that frame on the native engine. A prototype borrowed it on the lift and stood its host over the page slot. The first frame of that host showed its previous bitmap, and the ring still dropped from 1,304 dark pixels to 0 on every handoff (headless Chrome 159, 2026-12-05). An HTML-in-canvas draw can trail its paint (`drawTrailsPaint`, [#60](capture.md#60)), which fits that frame. The frame-level cause was not traced further.

The lifting copy is inert, as the root binding's clone is, so only the live node beside it takes focus, input and the accessibility tree (`cloneVisualSnapshot`). Flight on CI's Linux runner showed the fault (2026-12-05). The scene's renderer was slow to start, and a Move control on the copy, first in document order, took keyboard focus. Space then toggled the copy, which has no handler, so the card never landed and `gate:lab-interactions` timed out.

Preparation also requires the page copy to be visible by computed style (`checkVisibility` with visibility and opacity), so a scene that hides its own copy never sees the node flash. The crossing itself takes the live node unconditionally. Owners are `Surface.tsx`, `gate:genie-restore-flash` and `probe:api-preparation`.

<a id="65"></a>

## #65 — A lift releases the page only onto pixels read after the lift began

On the page-to-lifting edge, the store asks each part's source for an immediate capture with `repaint({ immediate: true })`. Each paint carries `read`, the order in which its raster read the DOM. The lift stays closed until every part uploads a paint whose `read` is at or past `nextRead()` from that request. `CrossingEvidence.contentCurrent` carries this to the kernel law. Readiness keeps its own meaning: pixels exist.

`CURRENT_CAPTURE_WAIT_MS` bounds the wait at 500 ms, about ten times a measured capture of 30 ms, so a source that stops answering cannot hold a crossing open. Replacing one part's source resets only that part's read floor.

<a id="66"></a>

## #66 — Declarative motion stands still while a canvas holds the content

While a canvas holds a Surface's content, the content's CSS animations, CSS transitions and Web Animations pause, and they resume where they stopped. The store pauses motion on the page-to-lifting edge, before it requests the capture, and resumes it only when the page holds the content again.

A `live` part pauses on the same edge and resumes on the frame the canvas first presents it. When the page takes a `live` part back, the store rewinds the part's running animations to the moment the scene's last uploaded capture read the DOM. So `live` promises two things: the scene's first frame shows the page's last pose, and the page resumes from the scene's last pose. Between those frames the scene follows the content, at most one capture behind (#64). Measured 2026-12-05 by gate:handoff-fidelity in Genie at DPR 2, with the other windows still. With a deliberate fault that ignored three of every four calls to present a held Surface, the lift differed by 9,680 px with the pause and 11,846 px without it. The landing differed by 8,591 px with the rewind and 12,288 px without it. The remainder is the edge band of #5.

`holdMotion` and `releaseMotion` in core pause and resume every animation under both the live root and the capture root. `holdMotion` sets each animation's time back after pausing, because a pause lands a frame late; without it the snapDOM lift differed by 10,816 px against 8,609. `matchMotion` puts each copy at its original's pose after insertion. It copies a running original's start time, because a current time set on a copy whose play is pending lands a frame late; with the current time, the same lift differed by 10,758 px against 8,600. `rewindMotion` moves running animations back by a duration. Each part owns its own pause. A consumer's own `requestAnimationFrame` loop or `<video>` is outside it (#67).

<a id="67"></a>

## #67 — Consumer clocks stop on `onFreezeChange`, before the capture

`onFreezeChange(frozen)` and `useFreezeSurface()` report the motion pause of #66. They turn on at the lift's first frame, before the requested capture, and off when the page holds the content again, including after an abandoned lift. A Surface whose every part is `live` freezes from the lift to the canvas's first presentation, matching #66. A consumer with its own clock, such as an animation-frame loop, a timer or a `<video>`, stops it on this signal. `onPresentationChange` fires after the capture, which is too late. The name is "freeze" because "hold" already means the renderer hold.

<a id="68"></a>

## #68 — A crossing waits for evidence, not for time

`Surface`, `Surface.Root` and `SceneSurface.Root` take no `timing`. The page lets go on the frame the scene has drawn a capture taken after the lift. Without a driver, the progress ramp is a step. There is no dwell, because #66 pauses motion on the lift's first frame and a wait would only hold still content longer. A pending capture keeps frames coming until its 500 ms bound (#65).

Motion outside the captured content rides a carrier that the page and the mesh both read (#30, `logoMotion.ts`). A lift test that needs a window holds the lift with a declared part whose presenter arrives late.

<a id="77"></a>

## #77 — A capture transition applies each update once, behind its cover, within a bound

`useCaptureTransition()` returns a handle whose `start(target, update, options)` runs each update once, in request order. While an effect is connected through `useCaptureTransitionEffect`, the update waits until the effect's cover mesh has drawn a capture of the outgoing state. The draw must reach the default framebuffer with color writes on and must draw triangles, the test of #25. The update then runs inside `flushSync`, and a capture of the incoming state may follow. The page keeps the live content throughout, so no renderer hold moves.

Every wait has a bound. Each capture request waits at most 1 s for a frame whose upload carried its paint, and the outgoing request's bound also covers the wait for the cover draw. The first request waiting in the queue waits at most 1 s for its effect to accept it. When that bound expires, the queue calls `finish()`: every running effect ends and every waiting update applies in order. A queued request otherwise waits as long as its effect holds it, and a Distortion Wave page wave runs 3.6 s. Both bounds are 1 s, about three times a 320 ms Postcard wipe. They stay separate from the 500 ms lift bound of #65.

With no effect connected, under reduced motion, or for a target outside the document, the update runs at once. An update that throws is reported asynchronously and ends only its own run. `captureTransition.test.ts` pins the queue, and `instruments/paired-capture` checks the cover draw and upload order on both engines.

<a id="89"></a>

## #89 — The page paints a held Surface's text the way its copy does

A Surface's page slot carries `will-change: transform` in both bindings: `buildSurfaceSlotStyle` for `/gpu`, and `useBodyColor` for the root binding's `Surface.HTML` page element. The layer makes Chrome paint the slot's text with grayscale antialiasing, the only kind a canvas copy can hold (platform.md #41). Without it, Chrome on Linux paints page text with LCD subpixel antialiasing, and every handoff changed every glyph's edges. `pageStyle` cannot set `will-change`.

The layer also makes the slot a stacking context and the containing block for `position: fixed` descendants (authoring.md, "The page slot is a layer"). `probe:page-layer-cost` prices it on m2 (Chrome 159, scale 2, 6 paired blocks, 2026-12-05). Each layer adds its slot's area, 141,600 device px for a 236 × 150 px card; memory dumps did not resolve a change in tile or GPU memory. The renderer's compositor thread spends about 7 µs more per Surface on each scrolled frame: 0.36 to 0.39 ms with 50 Surfaces, in all 6 pairs of each of three runs. The main thread's cost at 50 measured −0.05 to +0.16 ms across those runs. The 95th-percentile frame interval stayed at 16.7–16.8 ms.

An inline slot (`as="span"`) is an inline-block. Chrome gives a `display: inline` box no layer for the hint, and on macOS the inline slot's page text then drew 1,137 of 41,168 pixels off its scene copy in `gate:gpu`. The page slot carries `data-munari-page`, and the library stylesheet sets `display: inline-block` on a span slot that is not `hidden`. A reflowed slot's inline `display: none` still wins.

On Linux the layer's text and the ride's canvas copy can round a channel one step apart where the content is scaled. On the scaled postcard, `gate:paired-capture` measured 2 pixels one step apart between the page and the held frame (CI and a matching container, Chrome 158, 2026-12-05); m2 measured none. Its pixel distance ignores a channel difference of one step. An early commit still changes 754 pixels by more than one step, up to 155.

<a id="91"></a>

## #91 — A snapDOM copy draws no selection highlight

A copy that snapDOM rasterizes shows the selected text without Chrome's selection highlight, on both entries and in both directions of a handoff. snapDOM does not paint `::selection`, and no DOM stand-in matches Chrome's selection paint. Measured 2026-12-05 on an Apple M2 in Chrome 159, with the note paragraph of gate:handoff-fidelity's fixture selected:

- The handoff without the highlight differed by 2,115 px at DPR 1 and 7,972 px at DPR 2, at most 76 levels per channel.
- A CSS Custom Highlight over the same range paints only the text's content area. Chrome's selection covers the line box, so the stand-in was 199 to 1,496 px off at DPR 1 and 397 to 5,236 px off at DPR 2.
- A span with `background: Highlight` matched only for Helvetica at `line-height: normal`. For system-ui, Georgia and -apple-system it moved the glyphs, by up to 203 levels.

An approximate highlight would still be a wrong frame, and it would rewrite the DOM on every capture, so the copy draws none. HTML-in-canvas draws the live node and keeps the highlight.

gate:handoff-fidelity excepts exactly this difference. On snapDOM rows of the fixture's selection step, a differing pixel is excepted only when one frame shows the page with the selection and the other the page without it, both exactly. The page frame before the selection step's lift is the first. The page frame before the plain step's lift is the second. Any other change to the copy still fails, such as text that moved.
