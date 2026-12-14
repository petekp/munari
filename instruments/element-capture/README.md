# element-capture

Checks that the kept copy `useElementCapture` draws matches the page element
it copies, pixel for pixel, and that it refuses what it cannot match.
`npm run probe:element-capture`. Local; CI does not run it.

Each target in `index.html` and `fixtureContent.ts` is a page element that a
copy can get wrong: a code block and prose from the lab, a zebra table row,
list items with `::marker` and counters, an item numbered by CSS alone (a hidden sibling and a `counter-increment`), a container-query card,
`::first-line` and `::first-letter`, a field with `::placeholder`, boxes at
0.25 and 0.5 px offsets, a 213.5 px wide box, a box whose right and bottom
edges end half a device pixel past a whole one, a box under a 0.25 px translated
ancestor, a flex row whose items end on and off whole 1/8 px, a grid with
space-separated `grid-auto-rows`, a list numbered by a counter its own items
start, webfonts, a lazy image, an outer target holding an inner one, CMS
articles of 53 to 6,657 elements, and boxes with text and an input that Chrome
paints at their position rounded to a device pixel (platform.md #51):
`will-change: transform` at 0.25, 0.5 and 0.75 px, a plain box half a pixel
inside such a layer at 0.25 px, and `contain: paint` at 0.75 px.

Each run launches Chrome once per device scale (`ELEMENT_CAPTURE_SCALES`,
default `1,2`). For each capture engine (`ELEMENT_CAPTURE_ENGINES`, default
`html-in-canvas,snapdom`) it builds each target's copy with
`buildElementCopy` (`packages/react/src/primitives/elementCopy.ts`), the code
`useElementCapture` loads, and captures it through the installed engine. The
capture canvas is compared with a viewport screenshot over the device pixels
the page paints the target on, as `probe:capture-copy` does. A pixel is a miss
when any channel differs, or when it is not opaque, because every target has
an opaque background. The exception is the box's outer row and column: a box
edge between device pixels leaves those pixels partly covered, so they are
reported apart as `edge`, with their difference once drawn over the page
pixel just outside the box. Each row also counts the page pixels outside the
frame, the store region `useElementCapture` and `ElementSurface` show: a pixel
is outside when its centre is, as a rasterized plane drops it. The nested target also runs with its inner
element held, as a hold hides it, and each copy reports how many page pixels
in the target's box changed while it was held.

The zebra row, the list item that shows a counter from outside it, and the
6,657-element article must be refused with `table-part`, `counter-outside` and
`content-too-large`.

`ENGINE_LIMITS` in `run.mjs` lists the targets an engine draws differently
from the page whatever copy it is given, with the pixels each differs on at
each device scale. snapDOM clones and restyles the copy itself. It draws the
copied list item's marker without its `::marker` color, and the paragraph's
first line without its `::first-line` color. It inlines lengths rounded to 6
significant digits. At DPR 2 the page sets text that follows `counter()`
content 1/128 px further right than snapDOM's SVG image does. Chrome lays out
two adjacent text runs that way on the page but not in the image, and one
letter of the list numbered by its own counter lands on another sub-pixel.
The run fails where a listed target matches, or where its pixel count
changes from the recorded one.

## Deliberate faults

Each must differ from the page wherever the shipped copy matched, or the run
fails:

- `fault-drop-property` drops the inlined `letter-spacing` from the
  webfonts copy.
- `fault-shift-1px` moves the code block's copy 1 px right.
- `fault-rounded-width` gives the 213.5 px box a whole-pixel width.
- `fault-precision` restyles the CMS article from getComputedStyle values,
  rounded to 6 significant digits.
- `fault-held-inner` copies the nested target without lifting the inner
  element's hold.
- `fault-frame-at-box` cuts the frame of the half-pixel target at its box
  instead of its footprint, dropping its right column and bottom row.
- `fault-layer-phase` lays the copies of `layer-0.25`, `layer-0.75` and
  `layer-ancestor-0.25` out at their layout phase, as if the page did not
  round where it paints them. The copy carries its root's own `will-change`
  and containment, and snapDOM's raster rounds them as the page does, so on
  snapDOM only `layer-ancestor-0.25` runs it. html-in-canvas rounds the copy's
  containment too, so no fault runs on `contain-paint-0.75`.

## Failures

The run fails when a built target differs from the page outside
`ENGINE_LIMITS` or matches inside it, when a refusal target builds or is
refused with another code, when a fault goes undetected, when a build holds a
frame past 33.4 ms (two 60 Hz frames), when the screenshot cuts off a target,
when holding a copy changed the page, when a webfont or the image did not
load, or when `STRICT_CAPABILITY=1` is set and the native engine is missing.

## Output

`ELEMENT_CAPTURE_OUT` (default a new `element-capture-<time>` folder in the
system temp folder) receives `report.json` and, for each row that differs, a
PNG of the page, the capture and a mask of the differing pixels side by side.
Once per scale the run prints, for each target, the build time (p50, p95,
max), the longest frame while it builds, and what reading every computed
property costs through getComputedStyle and through Typed OM. Each sample
follows a style change on the target.

`ELEMENT_CAPTURE_NO_FLAG=1` launches Chrome without
`--enable-features=CanvasDrawElement`. `ELEMENT_CAPTURE_ONLY` takes a regular
expression over `<engine> dpr<scale> <target> <law>`.

## Limits

The screenshot is Chrome's composited viewport, so the comparison covers what
the capture shows drawn 1:1 at the element's place; it does not draw the
capture through a scene. Headless Chrome draws at 60 Hz, so the frame check
does not see a 120 Hz display. Build times are one machine's main thread and
leave out the engine's paint.

Each target is compared at one page position. Of four page positions tried
for `cms-visible`, its copy matched at both device scales at two, this one
included. At the other two it missed on up to 11 px at DPR 1 and 156 px at
DPR 2, on list markers and a few glyphs, while every element of the copy laid
out at the page's offsets to 1/64 px (2026-12-12). In a later sweep, every
miss came from a shape drawn as a path that shared one of Chrome's GPU raster
tiles with the article. The main one is the dashed border inside
`nested-outer`. Such a path changes the page's antialiased edges in that
tile and not the copy's
([platform #52](../../docs/platform/gpu-raster.md#item-52)). The two
earlier misses were not measured again.
