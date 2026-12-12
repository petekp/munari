# element-capture

Compares a library-kept copy of a page element with the page pixels of the
same element. `npm run probe:element-capture`. Local; CI does not run it.

The question is whether a copy built outside the element can stand in for it
pixel for pixel. Each target in `index.html` and `fixtureContent.ts` is a
page element that a copy can get wrong: a code block and prose from the lab,
a zebra table row, an `<ol>` item with `::marker` and counters, a
container-query card, `::first-line` and `::first-letter`, a field with
`::placeholder`, boxes at 0.25 and 0.5 px offsets, a 213.5 px wide box, a
box under a 0.25 px translated ancestor, webfonts, a lazy image, an outer
target holding an inner one, and a CMS article.

Each run launches Chrome once per device scale (`ELEMENT_CAPTURE_SCALES`,
default `1,2`) and, for each capture engine (`ELEMENT_CAPTURE_ENGINES`,
default `html-in-canvas,snapdom`), builds each target's copy with each
law in `copyLaws.ts`:

- `copy` is `copyElementForCapture` from the root binding, sized by the
  fractional border box `untransformedBox` reads.
- `copy-integer` is the same copy sized by `offsetWidth` and
  `offsetHeight`, as `useElementCapture` sizes it.
- `copy-phased` lays the copy out at the page box's sub-pixel offset from
  the device pixel below it, in a store 2 CSS px larger: the layout part of
  the offset in `left`/`top`, the part from ancestor transforms in
  `translate`.
- `clone` is the /gpu structural clone (`cloneVisualSnapshot`) in a
  capture root docked beside the element, as a Surface's is.

The capture canvas is compared with a viewport screenshot over the device
pixels the page paints the target on, each edge snapped to its nearest
device pixel, as `probe:capture-copy` does. Any differing channel counts,
and so does any capture pixel that is not opaque, because every target has
an opaque background. A box the screenshot cuts off fails the run. Each copy
is built and compared with the page in one of three conditions:

- `plain`, the page as authored.
- `layer`, with `will-change: transform` on the element, as /gpu puts on a
  page slot (decisions.md #89).
- `grid`, which adds the translate that moves the summed translation of the
  element's ancestors onto device pixels (decisions.md #113).

The nested target also runs with the inner element held (hidden, as a hold
hides it), with and without the holds lifted while the copy is built. On the
plain page, each copy also reports how many page pixels in the target's box
changed while it was held. Each row reports layout drift: the largest
difference, in CSS px, between a page box (or a text node's first line box)
and its copy's, relative to the target.

## Deliberate faults

Each must differ from the page wherever its base law matched, or the run
fails:

- `fault-drop-letter-spacing` drops the inlined `letter-spacing` from the
  webfonts copy. The fixture scopes that rule to the page cell, so the
  copy's class names cannot restore it.
- `fault-shift-1px` moves the code block's copy 1 px right.
- `copy-integer` on the 213.5 px box rounds a fractional width.

The run also fails when no fault was judged, when a webfont or the image did
not load, or when `STRICT_CAPABILITY=1` is set and the native engine is
missing. A target that differs does not fail the run: read the report.

## Output

`ELEMENT_CAPTURE_OUT` (default a new `element-capture-<time>` folder in the system temp folder) receives
`report.json` and, for each row that differs, a PNG of the page, the
capture and a mask of the differing pixels side by side. The run also prints
copy build times (p50, p95, max) per target and per CMS article of 53, 417,
1665 and 6657 elements, for `copyElementForCapture`, its computed-style
reads alone, and `cloneVisualSnapshot`. Each sample follows a style change
on the target and ends with the copy attached to a parked host and laid out.

`ELEMENT_CAPTURE_NO_FLAG=1` launches Chrome without
`--enable-features=CanvasDrawElement`.

## Limits

The screenshot is Chrome's composited viewport, so the comparison covers what
the capture would show drawn 1:1 at the element's place; it does not draw the
capture through a scene. Edge rows of a fractional box count partial coverage
as a defect. Build times are one machine's main thread and do not include the
engine's paint.
