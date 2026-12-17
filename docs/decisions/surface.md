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

The binding projects client coordinates relative to the GL canvas's own client rectangle. Core mapping takes viewport-local coordinates. One shared observer reads placements, including position-only changes in an idle canvas, and invalidates only the placements that changed. It reads every frame while a box moves. After 4 unchanged frames it rests and requests no frame, and browser observers wake it. Each sized box is held by two IntersectionObservers whose root boxes sit one whole CSS px inside it at one corner and one px past it at the other; Chrome truncates a fractional `rootMargin`, so a root box equal to the box misses a quarter-pixel move from a fractional start. A ResizeObserver watches each box and the viewport, a MutationObserver watches the `style`, `class` and children of each box's ancestors, and capture-phase `scroll`, `transitionrun` and `animationstart` events wake it. A running, time-driven animation of an ancestor that is not paint-only keeps it reading. A box that overflow clips on both sides of one axis cannot be held this way, so a page with one keeps reading every frame. Reading every frame kept Chrome producing frames on pages that drew nothing: the tear-planner and fisheye /gpu lab pages spent 9.2–12.2 ms/s of main thread, and 1.2–1.8 ms/s, as much as a blank page, with the reads stopped (`probe:idle-render` cost mode, m2, Chrome 159, three rounds, 2026-12-13). `gate:idle-zero` moves a watched box by a stylesheet rule, a layout shift, ancestor transforms, a style change, a Web Animation, a transition, two scrolls, partial and full clipping, element replacement and a viewport resize, at DPR 1 and 2. Each move must be reported with the settled box, and the observer must run no animation-frame callback at rest. Served faults that keep it reading, drop the root boxes, or drop the ancestor MutationObserver each fail it. A change that only clips, such as a `:hover` rule that sets a border radius, moves no box and fires no observer, so it is not reported until something else wakes the observer. A rotated block is measured from three zero-size probes, so the host stands in the block's own coordinates.

Renderer loss or unmount returns a handoff to its page hold and discards preparation evidence. Author intent survives, and recovery prepares again. Development builds warn after 10 s (`WAIT_WARNING_MS`) when a requested presentation still waits for an available renderer or its preparation, except while every presenter it waits for is outside the camera frustum, where three skips its draw. Waiting for a camera move is the scene's choice. They warn once 10 frames in a row (`DROPPED_TAIL_RUN_FRAMES`) have each dropped a presentation drawn into a render target that no screen draw closed with `useSurfaceOutput`, a Surface that would otherwise wait in silence. That warning counts frames, because a demand canvas can go idle before any time limit. They warn after the same 10 s (`UNMATCHED_CANVAS_GRACE_MS`) when a Surface registers with a host that no mounted canvas holds, naming the canvases that are mounted, on both bindings. No warning forces a handoff.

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

`FrameSurface` replaces a tainted source canvas with a blank stand-in. It checks when the runtime is created and at every publish, because any draw can taint the canvas and only a resize clears it. The check copies one texel of the canvas into a 1×1 texture on the renderer's WebGPU device or WebGL 2 context, and the browser throws a SecurityError for a tainted canvas before it copies anything. A renderer with neither handle falls back to a CPU readback, which is synchronous and can cost a frame. Each Genie film minimize mounts a new `FrameSurface`, and under HTML-in-canvas that readback took 38 to 42 ms. With the film declared `'same'` the minimize's worst frame gap fell from 66.6 to 83.3 ms to 33.3 ms, in 4 of 4 paired loads; under snapDOM the check took about 4 ms and the gaps did not change (M2, headless Chrome at 60 Hz, dev server, 2026-12-15). `probe:genie-first-flight` then found no frame gap over 16.8 ms in any of its 12 film flights. When the runtime releases the texture's storage, for a resize or a switch to or from the blank stand-in, the frame it last uploaded no longer names what the texture holds. It issues no draw or presentation receipt until the next upload names a frame. Kept, an upload of generation 0 followed by a tainted publish let a transfer for generation 0 present the blank stand-in (`gate:frame-surface`, tainted stage), and a resize past the texture limit let one present storage that never uploaded (`FrameSurface.test.ts`). A source whose `origin` is `'same'` promises that everything drawn into its canvas, whether image, video or canvas, is same-origin or was fetched with CORS (`crossOrigin` set and allowed by the server), and `FrameSurface` never checks it. A false promise fails the upload: WebGPU still reports the texture updated, so receipts name frames that were never shown, and the WebGL 2 fallback throws from `render()`. `createCanvasFrameSource` defaults to `'unknown'`, which is checked. `gate:frame-surface` counts the reads. `Surface` needs no origin check, because neither capture engine taints its canvas (platform.md #34).

<a id="82"></a>

## #82 — `<Loading>` reports when a scene is complete, and time is only a notice

`<Loading onLoaded>` calls `onLoaded` once, from a page animation frame, when every entry inside it is complete. The entries are each `Surface`, `SceneSurface` and `SurfaceCanvas`, each `useLoadingWait` or `LoadingPending`, and each nested `<Loading>` that is not `independent`. A Surface is complete when it is shown on the scene or has settled on its page presentation. A canvas is complete when it has drawn a frame that held nothing back (#81). A `SceneSurface` whose mesh is outside the camera frustum never draws, so it stays owed until a camera brings it into view; a scene that does not want to wait for it wraps it in `<Loading independent>`. While every presenter a Surface or `SceneSurface` still owes is outside the frustum, its entry waits for `'view'` instead of `'presentation'`, and the boundary's 10 s development warning leaves it out. The boundary finishes only when two checks one frame apart agree and nothing joined, left or changed between them, which catches a wait added by passive effects (#57). An app wait set to an `Error` holds the boundary until the wait changes. `useLoadingStatus` reads the nearest boundary's entries.

An entry shown on its page presentation, and an unavailable one, carries `reason`: the `SurfaceRefusalCode` that ruled the scene out, the same code `SurfaceStatus.reason` reports (status.md). A Surface not asked into the scene has a null reason. A `SurfaceCanvas` that skipped a software renderer is unavailable with `'software-rendering'`. The boundary carries no English. An app writes its own wording or calls `formatSurfaceStatusReason`, and only the public entries import that table, so a page that never calls it does not ship it (`tests/boundary.test.ts`). The English reason it carried until 2026-12-12 put the table, about 0.7 kB gzip, in every root page.

Time never finishes a load. A boundary past `late.afterMs` of frame or visible real time calls `late.onLate` once, after nested notices (loading D3), and keeps waiting; the app decides what a late load shows. The library has no Suspense integration and no timer.

`<Surface loading="lazy">` prepares its scene presentation only once its page presentation comes within half a viewport of the viewport. Until then its entry is `deferred` and does not hold the boundary, as a lazy image does not hold the page's `load`. The default, `eager`, prepares at mount.

The page presentation is the first frame and stays until the lift. A finish can carry a `pageLook`: CSS background-image layers and a box-shadow that Munari writes as `--munari-body-image` and `--munari-body-shadow` on the page copy, and as `none` in the capture. A `SceneSurface` has no page presentation (#43), so the app places its own placeholder until the boundary loads. Plans and measurements: [docs/loading/](../loading/README.md).

Not yet built from [the loading spec](../loading-spec.md): the capture and `FrameSurface` entries, the `CaptureStatus` rename, the renderer-status fallback reason, and `gate:loading`.

<a id="128"></a>

## #128 — A Surface adds one element to its parent, and a copy of its content counts for nothing

Each Surface adds one element where it is declared, its Surface element, marked `data-munari-surface-element` on both bindings and of the `as` type on the root binding. It holds the page slot and, after it, the dock that parks the capture host. Selectors that count or match siblings, such as `:nth-child` and `+`, then see the same element whichever side shows the content. With the dock beside the slot, a striped row changed stripe at each handoff and every row after it took the wrong stripe. `gate:handoff-fidelity` fixture/rows differed on 10,964 px at DPR 1 and 42,670 px at DPR 2 (M2, Chrome 159, 2026-12-12). A `target` moves this element, and React's `Activity` hides it.

The Surface element is the one the parent lays out, so the root binding's `pageClassName` and `pageStyle` style it, and the page slot fills it. A part placed with them, such as `gridArea: 1 / 1`, keeps its place, and a selector such as `.window > .page` still reaches it. A part with `hidden` leaves the parent's layout: its Surface element becomes `display: contents`, and the dock inside keeps parking the host. With the page props on the slot, a part placed in a grid's second column was laid out in the first, at x 0 instead of 150. A hidden part kept a grid cell of its own, which pushed the next part down to y 90 and made the grid 180 px tall instead of 90 (`probe:api-composition-check` placed-parts, M2, Chrome 159, 2026-12-13).

While the scene shows the content, the slot is held as before, and the element around it is held as a box. `setSurfaceHeld` in core applies both holds for both bindings: the slot before the box, and at release the box before the slot, so focus the slot's release gives back never lands under a box still hidden. A box hold hides the element's own paint, and with `layout="reflow"` its box (`display: contents`). The content parked in the dock sets its own visibility, so the hidden box does not hide it. The hold writes neither `opacity`, `inert` nor `aria-hidden`, which no descendant can undo, so the host in the dock keeps showing the scene's content and taking its input. On both bindings the holds release before the content returns to the slot, and apply after it leaves. A focused field returned into the slot under the held element read its selection as [0, 0] from then on (`probe:api-regressions` focus, M2, Chrome 159, 2026-12-13).

While the capture root holds a copy of the content and the page holds the live content, the page's counters count both. A copy that the scene shows (the root binding's resting copy, and `/gpu`'s copy while it lifts) is followed by a zero-size element before the capture host. It steps every counter the copy steps by the opposite amount (`copyCounterBalance.ts`). Chrome changes list numbers only from list-item boxes, so the balance is a list-item while it takes back list items. The hidden copy that holds the page's layout while the scene shows the live content gets `contain: style` instead (`surfacePageSnapshot.ts`). Without them, the items after a Surface in an `<ol>` renumbered, on 215 to 752 px. In a reversed list the copy and the balance both raise the item count, so its numbers stay wrong while a copy is shown.

An outside list marker paints before its item's box. The capture pads for it (#97). snapDOM copies the subtree without the list around it, so a plugin sets each copied list item's `list-item` counter to the page's value, counted in tree order as CSS counts it (`snapdomListMarkers.ts`). Since 3.10.1 snapDOM numbers a captured `<li>` itself, but only when that item is the capture root and its parent is the list (zumerlab/snapdom#610). A Surface's capture root is its parking frame, so the plugin is still needed. A named counter that reaches the content from outside still restarts in a snapDOM copy.

All 32 list and rows handoffs, on both bindings and both engines at DPR 1 and 2, differ on 0 px. Each piece taken out alone brings its failure back at DPR 1: the dock beside the slot 10,964 px, no balance 237 px, no `contain: style` 237 px, no marker pad 70 px, and no snapDOM counter 70 px (2026-12-12). Without the plugin on snapDOM 3.10.1, the list handoffs still differ on 70 px at DPR 1 and 229 px at DPR 2 (2026-12-13).
