# Decisions: element copy

How element capture copies a page element so its texture matches the page. Capture engines, alpha, storage and pacing are in [capture.md](capture.md). Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="123"></a>

## #123 — Element capture draws a copy laid out at the element's sub-pixel phase

`useElementCapture` never writes to the developer's element. On its first capture it loads `elementCopy.ts` with `import()`, and `buildElementCopy` copies the element's subtree beside it. The copy inlines each element's computed style, read through Typed OM, which keeps lengths at full precision and leaves `auto` and percentages to lay out again inside the same structure. getComputedStyle, which rounds lengths to 6 significant digits, is the reader only where Typed OM is missing. Author `::before`, `::after`, `::first-line`, `::first-letter`, `::placeholder` and `::marker` styles become generated rules, and a list item's ordinal comes from `start` and `value`. The copy's root takes the element's border box at full precision. It sits at the box's offset from the device pixel above and left of it, inside a store 2 CSS px larger. The layout share of that offset goes in `left`/`top` and the transform share in `translate`, because Chrome snaps the two differently. The root's `transform`, `translate`, `rotate` and `scale` are reset. A frame's `width` and `height` are the box, and the texture's offset and repeat select the box from the store. Holds inside the subtree are lifted while it is read.

A build never blocks a frame. It copies in 4 ms slices and yields through a MessageChannel task between them. A change to the page between slices discards the build and starts another, so content that changes faster than it can be copied keeps its last copy on screen. `ELEMENT_COPY_LIMIT` (1,900 elements, at most about 0.97 s of building at the slowest measured 0.512 ms per element) bounds how long a copy takes to appear, and a larger element is refused before anything is read.

Content with no faithful copy is refused with a code on `CaptureStatus.code`, from the `SurfaceRefusalCode` vocabulary both entries export (#117):

- `table-part`: a table row, cell or section, which lays out only inside its table.
- `counter-outside`: content that shows a CSS counter carried in from outside it, including a list item whose author content shows `counter(list-item)`. Chrome's author `counter(list-item)` ignores `value`: the page showed 5 where the copy, numbered by `value`, showed 8.
- `content-too-large`: more than `ELEMENT_COPY_LIMIT` elements.
- `no-single-box`: an inline element, which can break across lines, or a `display: contents` element, which has no box.
- `unsupported-content`: canvases, media, embedded documents, custom elements and shadow roots, unless `exclude` leaves them out.

Measured by `probe:element-capture` on m2 (headless Chrome, 2026-12-12). On the native engine at DPR 1 and 2, the copy matches the page with no differing pixel on all 17 targets the law builds, and on one of them again with a held inner element. The page position matters. Of four positions tried for the 53-element article, its copy matched at both scales at two. At the other two it missed on up to 11 px at DPR 1 and 156 px at DPR 2, on list markers and a few glyphs, though every element of it laid out at the page's offsets to 1/64 px. The cause is not known. All five deliberate faults differ wherever the law matched. Sized by `offsetWidth`, the earlier copy matched 1 of 15 targets. Lengths rounded to 6 digits missed a 53-element article by 2,090 px at DPR 1 and 10,236 at DPR 2. A held inner element showed hidden on 10,560 and 42,880 px. Inlined as resolved colors, the text-fill and decoration colors stopped following a `::first-line` recolor, missing on 5,604 px; a color equal to `color` is inlined as `currentcolor`. Reading getComputedStyle, with Typed OM only for the lengths it rounded, cost 30% less (566 against 806 ms on 1,665 elements) but mixed resolved and computed values: a flex item whose used width survived rounding kept it as its basis and grew again, to 114.890625 px where the page laid out 114.875. Yielding through `scheduler.yield()` held frames for 83–117 ms, because its continuation runs ahead of rendering. Task yields held none past 16.8 ms at 60 Hz, and the 1,665-element build took 746–853 ms over three runs.

snapDOM clones and restyles the copy it is given, so four targets differ under it with any copy. It applies `::first-line` to the `::first-letter`, drops the `::marker` color, numbers a counter its own items start from 4 where the page shows 1, and rounds lengths to 6 digits again. The probe lists them in `ENGINE_LIMITS` and fails if one starts to match.

<a id="124"></a>

## #124 — ElementSurface draws an element's copy on a /gpu canvas, placed by the element

`ElementSurface` from `/gpu` draws the #123 copy of an element the developer renders, through a `/gpu` material, where the page draws the element. The element stays on the page and keeps its layout; no renderer hold moves it. Whether the copy replaces it while the scene draws is #125. It runs Surface's runtime with the element as the box it is placed from: each tick reads the element's client rect in the frame that draws, `matchDomPose` maps it into the canvas, and the placement watch requests a draw when the element moves against the canvas. A ResizeObserver supplies the size. A page that never imports it pays nothing: `gate:payload` measures an ElementSurface page at 84,056 B gzip, 3.8 KB over a `/gpu` Surface page, which grew by 122 B.

The plane is the element's footprint: its border box rounded out to whole device pixels. The page paints an edge that ends partway through a device pixel into that whole pixel, so a plane cut at the box drops it: a 111.5 px tall form lost its bottom border row, 320 differing pixels at DPR 1. The page rect is carried out to the footprint through the same scale, and `ctx.size` is the footprint's size. Pixel snap (#22) lands the copy's store, not the box, on the device grid, so the box keeps the sub-pixel phase #123 laid it out at; snapping the box shifted a quarter-pixel form by a quarter pixel.

The canvas can draw the copy where the page draws the element only when both move together and nothing between them changes how the element looks. An element that can't be drawn there is refused with a code, and nothing is drawn:

- `placement-scroll`: the element and the canvas have different movers. A mover is a scroll container or fixed or sticky box on the containing-block chain, or the viewport. A scroll container an absolutely positioned element escapes does not count.
- `placement-transform`: a transform on the element or an ancestor rotates, skews or flips it. Positive axis-aligned scale is drawn.
- `placement-effect`: an ancestor the canvas does not share has opacity, a filter, a blend, a mask or a clip-path, or clips the box.

The library adds no layer to the element. Chrome on Linux paints page text on an opaque background with LCD antialiasing, which no canvas copy reproduces (platform #41); a Surface's own page slot carries a layer for it (#89), but a layer on the developer's element would make it the containing block for its fixed descendants and a stacking context. The author gives the element `will-change: transform` instead (authoring.md). Without it, `gate:gpu` on CI's Linux runner differed on 1,413 of 41,168 pixels, every one a glyph edge, on both engines.

A scroll inside the windowed canvas (#86) draws no frame: the copy rides on the canvas in the compositor. Measured by `gate:gpu` on m2 (headless Chrome, STRICT_CAPABILITY=1, 2026-12-12), the copy of the capture-fidelity form matches the page with no differing pixel on both engines at DPR 1 and 2, and at DPR 1 a quarter pixel down. Offsetting the drawn copy by 1 px differs on 2,280 px, and a scroller the canvas does not share is refused. `probe:element-surface-cost` measured, on the native engine and snapDOM, a median of 66–81 ms (p90 100–142 ms) and 77 ms (p90 121 ms) from attach to the first drawn frame over 10 loads at DPR 2. An attached Surface added a median 0.04 ms of main-thread time per frame idle, 0.03–0.10 ms while scrolling, and 0.30 ms (snapDOM 0.64 ms, at most 2.4 ms) while an animation moved the element.

<a id="125"></a>

## #125 — An exclusive ElementSurface hides its element while the scene draws the copy

An `ElementSurface` is exclusive by default. While the scene draws the copy, the copy stands in for the element, so an effect that moves, bends or fades the copy does not leave the element showing beneath it. `exclusive={false}` keeps the element visible and interactive under the copy, as the Selection scene does. Pete chose this on 2026-12-12: the library may hide the element and make it unclickable, and must give back all three of its visibility, inert and aria-hidden when the effect lands.

The hold is the page hold in `paint/pageHold.ts`, shared with the root binding's page slot. It writes `visibility: hidden !important` inline, sets `inert` and `aria-hidden="true"`, and marks the element `data-munari-held="paint"`. The element keeps its box, because the Surface is placed from the element's client rect each frame (#124). The priority is `important` because a normal inline write loses to an author's `!important` rule. The hold and the release each finish the `visibility` or `display` transition they start, because a `transition: all` element computes `visible` for the whole transition to `hidden`, and `hidden` until its clock moves on the way back. A focused descendant is blurred when the hold starts and focused again at the release if focus is still on the body.

The hold starts only once the scene has drawn the copy: the same evidence that moves a Surface's own content off the page (route `now` in `gl`). It ends when the Surface lands, when the renderer is lost and when the Surface unmounts. A copy that cannot draw, such as one refused or one with no capture engine, never hides the element. The release puts back each property only if it still holds the hold's value, so a page write made during the hold survives. Holds are counted per owner, so two Surfaces on one element release it only when both let go. The copy reads the element's computed style, so a read lifts the hold for its synchronous duration and settles any transition it started before the next paint.

The element's own chrome (radii, shadow, outline) sizes the store's pad, so its shadow draws at the handoff, outside its box.

Limits: a descendant styled `visibility: visible` stays visible through the hold, over the copy, although inert keeps input from it (authoring.md). A CSS animation on the element keeps running on the page while the copy holds the pose it copied, so a landing can jump to the page's pose.
