# Decisions: Surface API and presentation evidence

Rules for the public Surface components, placement, and the receipts that prove a frame reached the screen. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="24"></a>

## #24 — A frame counts as presented only when a receipt names it

A caller-owned canvas enters through a `FrameSource`: a stable identity, a generation that advances only on publish, fixed sRGB and alpha interpretation, and a notice after each write. Several publishes may merge into one upload, named by the latest generation.

Publish, upload and draw are separate facts, and setting `texture.needsUpdate` proves none of them. Before each draw of the target mesh, the binding uploads the texture on the drawing renderer and labels that version once. A `FrameDrawReceipt` names only a frame that was both uploaded and drawn. Labelling from three's upload callback was rejected, because it runs for any renderer on the page. A held draw (#81) issues no receipt.

A receipt proves that the renderer held the frame, not that the material sampled it. So a `material="none"` material must sample `useFrameTexture()`.

`gate:frame-surface` compares the receipts with framebuffer pixels.

<a id="25"></a>

## #25 — A draw releases a presenter only if it reached the screen with color

Traversing a mesh is not showing it: three runs `onAfterRender` for color-disabled materials and off-screen targets. So releasing another presenter needs a `PresentationReceipt`, which core accepts only when transfer, source and revision match and the generation is new enough.

Readiness has two stages. The first is a `warm-up` draw with no color, depth or stencil writes, or a color draw to the screen. It must not require color, or a lifting Surface could never become ready. The second, which releases the other presenter, is a color-writing draw to the default framebuffer.

A draw into a render target counts only when the output mesh declared with `useSurfaceOutput` draws it to the screen with color. Keep that mesh outside a `BundleGroup`, because cached bundles skip mesh callbacks.

`gate:frame-surface` checks this on WebGPU and WebGL 2.

<a id="26"></a>

## #26 — A removed Surface asks the canvas for one more draw

Removing a Surface schedules no render by itself, so a demand canvas would keep the removed picture beside the restored page. The binding owns the draw that clears it. #126 in [surface-removal.md](surface-removal.md) sets when it runs.

<a id="42"></a>

## #42 — Placement, renderer loss and routing follow the actual canvas and source

The binding projects client coordinates against the GL canvas's own client rectangle.

One shared observer reads placements, including moves that change no size, and asks for a frame only for what moved. A canvas outside the window waits with that frame (#153). It reads every frame while a box moves and rests after 4 unchanged frames. Then browser observers and scroll, resize, transition and animation events wake it. Reading every frame was rejected, because it kept Chrome producing frames on idle pages.

Two IntersectionObservers hold each sized box. Each one's root box sits a whole CSS px inside it at one corner and a px past it at the opposite corner. One root box equal to the box misses a quarter-pixel move, because Chrome truncates a fractional `rootMargin`. Two cases remain:

- A box clipped on both sides of one axis cannot be held this way, so its page keeps reading every frame.
- A change that only clips, such as a `:hover` rule that sets a border radius, wakes nothing and is reported at the next wake.

A rotated block is measured from three zero-size probes.

Renderer loss or unmount returns a handoff to its page and discards its evidence. The author's request survives, and recovery prepares again.

Development builds warn about three silent waits, and no warning forces a handoff:

- after 10 s, a requested presentation still waiting for a renderer or its preparation, unless every presenter it waits for is outside the camera frustum;
- after 10 s, a Surface that names a canvas nobody mounted;
- after 10 frames in a row that dropped a presentation drawn into a render target with no `useSurfaceOutput`. This one counts frames, because a demand canvas can go idle first.

`gate:idle-zero` moves a watched box in every way the observer must see, and requires no animation-frame callback at rest. `probe:api-capture-cost`, run by hand, takes no copy while idle. It holds a form's copy to a p95 of 5 ms, one slice of an element copy to a p95 of 8.3 ms (one 120 Hz frame), and both to a max of 12 ms.

<a id="43"></a>

## #43 — Surface is one live HTML component with explicit parts

`Surface` holds one live HTML tree and accepts `inScene`. Its explicit form is `Surface.Root`, `HTML`, `Scene`, `Mesh` and `Anchor`, plus `Prewarm` (#76). `SceneSurface` presents HTML only in the scene, so without capture it is unavailable. The `<SceneSurface>` shorthand is one world unit high at the authored aspect ratio, while `SceneSurface.Mesh` is a plain 1 × 1 plane. `useElementCapture` observes native HTML in place, and `CaptureContent` supplies pixels authored separately. `canvasId` selects the `SurfaceCanvas` with that `id`.

The public presentation is `page`, `scene` or `null`. The author's request stays `requestedInScene` during a fallback. `onPresentationChange` reports who shows the content, and `onMotionComplete` the end of motion.

One mesh may show several named parts. `sampledParts` lists the extra sources its material samples, and all must be usable before the mesh is ready. A color-disabled pointer proxy supplies routing only. `layout="reflow"` removes the page slot only after a proven canvas presentation.

A manual presenter (`presentation="manual"`) covers every declared part and reports only its final compositor draw. `useSurfaceBeforeRender` runs once per render pass, after pose writers. `useSurfaceRefresh(handle?)` returns a function that requests a capture, which is no evidence of readiness.

`tests/surfaceTypes.tsx` checks the types.

<a id="45"></a>

## #45 — Retained content keeps React ownership and clips like the page

A Surface placed through a page target sits in a wrapper that React owns and never moves. The element that moves is the wrapper's only child. It returns to its wrapper before React removes an old parent, so a detach and attach in one commit keeps focus, field state and hydration.

Capture that prepares while the page still shows the content clips to the page's overflow ancestors. Rounded clips use a polygon within 0.1 device px of the curve.

The clip cases of `probe:api-regressions` require no unexpected pixel and a placement within 0.25 px. `gate:stress-page` and `pageTarget.test.ts` check the moves.

<a id="70"></a>

## #70 — No receipt for a frame that could not be drawn

`FrameSurface` and `Surface.Mesh` issue no receipt when the geometry leaves nothing to draw. `FrameSurface` also issues none in these cases:

- The source is larger than the device's texture limit. It is not uploaded, and development reports it once. DOM captures stop at `MAX_TEXTURE_EDGE` (#21).
- The source canvas is tainted. A blank stand-in replaces it.
- The texture's storage was reallocated, until the next upload names a frame.

Any draw can taint a canvas, so `publish()` checks each time. It copies one texel to the GPU, which throws for a tainted canvas and took at most 0.2 ms on the M2. A CPU readback took 38 to 42 ms under HTML-in-canvas, so it is only the fallback for a renderer with neither a WebGPU device nor a WebGL 2 context.

`origin: 'same'` promises that everything drawn into the canvas is same-origin or fetched with CORS, and skips the check. A false promise names frames that were never shown on WebGPU, and throws on WebGL 2. The default, `'unknown'`, is checked. `Surface` needs no check, because neither capture engine taints its canvas (platform.md #34).

`gate:frame-surface` and `FrameSurface.test.ts` check this.

<a id="82"></a>

## #82 — `<Loading>` reports when a scene is complete, and time is only a notice

`<Loading onLoaded>` calls `onLoaded` once, from an animation frame, when every entry inside it is complete:

- a `Surface` or `SceneSurface`, once it shows in the scene or has settled on its page;
- a `SurfaceCanvas`, once it draws a frame that held nothing back (#81);
- a baked environment (#135), a `useLoadingWait`, a `LoadingPending`, and a nested `<Loading>` that is not `independent`.

It finishes only when two checks one frame apart agree and nothing joined, left or changed between them, which catches a wait added by a passive effect (#57). An app wait set to an `Error` holds the boundary until it changes.

A `SceneSurface` outside the camera frustum never draws, so it stays owed, and its entry waits for `'view'`. Wrap it in `<Loading independent>` when the scene should not wait for it.

Time never finishes a load. After `late.afterMs` of frame or visible time a boundary calls `late.onLate` once, in a later frame than any nested notice, and keeps waiting. The app decides what a late load shows. The lab reveals a scene when it has loaded or at a 4 s late notice.

The boundary does not wait for web fonts. An app that needs its final faces adds a `useLoadingWait` on `document.fonts.ready`.

An entry shown on its page or unavailable carries `reason`, the code `SurfaceStatus.reason` reports (#117). The boundary carries no English. Only the public entries import `formatSurfaceStatusReason`, so a page that never calls it does not ship the table (`tests/boundary.test.ts`).

`<Surface loading="lazy">` prepares its scene presentation once its page is within half a viewport of the viewport, and does not hold the boundary before that. The default, `eager`, prepares at mount.

The page presentation is the first frame and stays until the lift. A finish's `pageLook` adds CSS background-image layers and a box-shadow to the page copy, through `--munari-body-image` and `--munari-body-shadow`, which are `none` in the capture. A `SceneSurface` has no page presentation, so the app places its own placeholder.

`loading.test.tsx` and `gate:stress-page` check this.

<a id="128"></a>

## #128 — A Surface adds one element to its parent, and a copy of its content counts for nothing

Each Surface adds one element where it is declared, marked `data-munari-surface-element`. It holds the page slot and, after it, the dock that parks the capture host. So `:nth-child`, `+` and other sibling selectors match the same way whichever side shows the content. With the dock beside the slot, every row after a Surface changed stripe at each handoff.

The parent lays out this element, so the root binding's `pageClassName` and `pageStyle` go on it and the slot fills it. On the slot, they broke grid placement. A `hidden` part's element becomes `display: contents`, so it takes no grid cell.

While the scene shows the content, `setSurfaceHeld` in core holds the slot and then the element, and releases them in the opposite order. So focus given back by the slot never lands under a hidden box. The element's hold writes no `opacity`, `inert` or `aria-hidden`, because a descendant cannot undo them and the dock inside keeps showing the scene's content and taking its input. The holds release before the content returns to the slot, or a focused field loses its selection.

On `/gpu`, the slot of a Surface without `size` is empty while the scene holds the content, and gets the content's size as its natural size (`contain: size`). So it still fills its container, and its width sets the content's. A width pinned at the lift was rejected, because the card kept it when the window changed. The natural width stays the one at the lift. So until the landing, an item in a flex row or a `1fr` grid track, or a box that shrinks to its content, gets no narrower than that, and such a box gets no wider either.

One natural width can't stand in for text that wraps. Where a parent shares its width out by what each item wants, as `flex: auto` items and `auto` grid tracks do, the slot would change width at the lift. The hold compares the slot's width before and after, and pins it there. Measuring the content's smallest and widest widths for the empty slot would lift these limits. It was not built, because it lays the page out two more times at each lift and can move a scroller inside the content.

CSS counters would count a copy as well as the live content:

- A copy the scene shows is followed by a zero-size element that steps every counter back (`copyCounterBalance.ts`). It cannot correct a reversed list, whose numbers stay wrong while a copy is shown.
- The hidden copy that holds the page's layout gets `contain: style`.
- snapDOM copies the content without the list around it, so a plugin sets each list item's number (`snapdomListMarkers.ts`). A named counter from outside still restarts in a snapDOM copy.

The capture pads for an outside list marker (#97).

`gate:handoff-fidelity` checks the list and rows fixtures, and `probe:api-composition-check` the placed parts. `SurfaceWidth.test.tsx` and `probe:surface-width`, run by hand, check the width.
