# Decisions: element copy

How element capture copies a page element so its texture matches the page, and how `ElementSurface` draws that copy. Hiding the element meanwhile is in [element-hold.md](element-hold.md). Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="123"></a>

## #123 — Element capture draws a copy laid out at the element's sub-pixel phase

`useElementCapture` never writes to the developer's element. On its first capture it loads `elementCopy.ts` with `import()` and copies the element's subtree beside it.

The copy inlines each element's computed style, read through Typed OM, which keeps full precision and leaves `auto` and percentages to lay out again. getComputedStyle rounds lengths to 6 significant digits. It reads author pseudo-elements, and everything where Typed OM is missing. Using it for more was faster and rejected, because mixing used and computed values changed flex layouts. Pseudo-element styles become generated rules, and a copied list item takes the page's own number (`listItemValues.ts`).

The copy sits in a store 2 CSS px larger, at the offset from the device pixel where the page paints the element. An element with `will-change: transform`, containment or `content-visibility: auto` paints at a rounded position (platform.md #51), so the copy takes that rounding from the element and each ancestor (`paintShift`). The layout share of the offset goes in `left` and `top` and the transform share in `translate`, because Chrome snaps the two differently.

### When the copy is rebuilt

A build never blocks a frame. It copies in 4 ms slices and yields through a MessageChannel task between them. `scheduler.yield()` was rejected, because its continuation runs ahead of rendering. A change to the page between slices starts the build over, and content that changes faster than it can be copied keeps its last finished copy on screen. The first build starts in a task after the page's next animation frame, so the ResizeObserver's first report does not ask for a second one.

An attribute write that changed nothing is not a change (`restoredWrites.ts` in core), because React writes an input's `name` and `type` back on every update. On a form control such a write is dropped only while every control still holds the state it had at the observer's last batch, because React toggles a controlled checkbox with those same writes. `/advanced` exports the filter as `withoutRestoredWrites` and the control reading as `controlsUnchangedSince`. A script that sets a property and leaves no record, such as `checked`, reaches the copy only with the next change that counts. An `aria-*` or `data-*` write that no style, custom element or capture reads is not a change either (#64), also between the slices of a build. One that the `exclude` selector names is a change.

`ELEMENT_COPY_LIMIT` (1,900 elements) bounds how long a copy takes to appear: about 0.97 s at the slowest measured 0.512 ms per element, under the 1 s wait in #77. A larger element is refused before anything is read.

### When the copy is behind

`copyBehind`, on `CaptureStatus` and on an ElementSurface's `SurfaceStatus`, says the copy on show is older than the element. Any change the copy follows raises it while a copy is shown. A frame of a running animation does not, because an endless animation would keep it raised. An ElementSurface reports it only from the ask for the scene until its page shows again, and a Surface that draws its own content always reports false.

It clears once the scene has drawn a paint of a copy whose build started after the last change (`copyDrawWait.ts`), because the scene draws a new copy a frame or more after it lands. A refusal, a failed build or a new source clears it too.

### What it refuses

Content with no faithful copy is refused with a code on `CaptureStatus.code` (#117):

- `table-part`: a table row, cell or section, which lays out only inside its table.
- `counter-outside`: content that shows a CSS counter carried in from outside it. This includes a captured list item whose author content shows `counter(list-item)`.
- `content-too-large`: more than `ELEMENT_COPY_LIMIT` elements.
- `no-single-box`: an inline or `display: contents` element.
- `unsupported-content`: canvases, media, embedded documents, custom elements, shadow roots and `mask-image`, unless `exclude` leaves them out, and an `<svg>` with a window event handler.

### What checks it

`probe:element-capture`, run by hand, compares the copy with the page on every pixel, with no tolerance on the native engine. snapDOM restyles the copy it is given, so a few of its targets differ, and the probe holds each to its recorded count (`ENGINE_LIMITS`). A shape drawn as a path elsewhere on the page can also change the page's own edges (platform.md #52). `elementCopy.test.ts`, `elementCopyFollow.test.ts`, `copyDrawWait.test.ts`, `restoredWrites.test.ts` and the `checkbox` and `lag` cases of `gate:gpu` check the rest.

<a id="124"></a>

## #124 — ElementSurface draws an element's copy on a /gpu canvas, placed by the element

`ElementSurface` from `/gpu` draws the #123 copy of an element the developer renders, where the page draws the element. The element stays on the page and keeps its layout. Each frame reads the element's client rect, `matchDomPose` maps it into the canvas, and the placement watch asks for a draw when the element moves against the canvas. A page that never imports it downloads none of it (`gate:payload`).

The plane is the element's footprint: its border box rounded out to whole device pixels. The page paints a partly covered edge into the whole pixel, so a plane cut at the box loses that row. `ctx.size`, `useElementCapture`'s `frame.width` and `frame.height`, and `getBounds()` give the footprint too. The pixel snap (#22) lands the copy's store on the device grid, not the box, so the box keeps its sub-pixel phase.

At rest, the default unlit plane samples a texel directly when both edges of the uploaded region line up one to one with device pixels. The check uses the final snapped pose and the origin of that upload. Scaling, turning, deformation and motion away from page placement keep linear filtering.

The Linux SwiftShader form comparisons in `gate:gpu` use CPU page rasterization and disable subpixel font positioning. Chrome 159 otherwise produced different text edges on the page and in capture. These comparisons still require identical pixels. Hardware runs retain normal font positioning and rasterization.

An element the canvas cannot draw in place is refused, and nothing is drawn:

- `placement-scroll`: a scroll container, or a fixed or sticky box, moves one of them and not the other.
- `placement-transform`: a transform on the element or an ancestor rotates, skews or flips it. Positive axis-aligned scale is drawn.
- `placement-effect`: an ancestor the canvas does not share has opacity, a filter, a blend, a mask or a clip-path, or clips the box. The element's own `mix-blend-mode` counts too.

The library adds no layer to the element, because a layer would make it a stacking context and the containing block of its fixed descendants. On Linux the author gives it `will-change: transform`, or its LCD text differs from the copy (platform.md #41, [authoring](../authoring.md)). The copy draws no selection highlight.

At rest an ElementSurface draws no frame, builds no copy and runs no animation-frame callback. Observers wake it, and its ResizeObserver sees a resize that only the element sees. Polling each frame was rejected.

The canvas answers for placement before each build, as each copy lands, and when it becomes ready, first or after a renderer loss. A placement refusal outranks what the copy reports, and stands until a build admitted after it lands. Only a build that was refused is built again: rebuilding whenever a canvas became ready built every element twice. After a renderer loss the new canvas draws the copy it has. An ancestor's inline style change that only moves the element starts no build, so a rotation added that way is not refused until the next one.

`elementPlacement.test.ts`, `ElementSurface.test.tsx`, `gate:gpu-scroll-sync` and the placement, `idle`, `resize`, `first-copy` and `turned-down` cases of `gate:gpu` check this.
