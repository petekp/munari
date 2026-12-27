# Decisions: what a handoff keeps identical on screen

Rules that keep the page and the scene's copy pixel-identical across a handoff. [fidelity-tolerances.md](fidelity-tolerances.md) lists the differences the checks accept, and [caret.md](caret.md) covers the selection in a snapDOM copy. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="89"></a>

## #89 — The page paints a held Surface's text the way its copy does

A Surface's page slot carries `will-change: transform` in both bindings. That layer makes Chrome paint its text with grayscale antialiasing, the only kind a canvas copy can hold (platform.md #41). Without it, Chrome on Linux paints page text with LCD antialiasing, and every handoff changed every glyph's edges. `pageStyle` cannot set `will-change`.

The layer also makes the slot a stacking context and the containing block for `position: fixed` descendants. It costs memory for the slot's area and about 7 µs of compositor time per Surface on each scrolled frame (`probe:page-layer-cost`, m2, Chrome 159, 2026-12-05).

An inline slot (`as="span"`) is an inline-block, because Chrome gives a `display: inline` box no layer. The library stylesheet sets that through `data-munari-page`.

On Linux, scaled text can still differ by one level per channel between the layer and the copy, and `gate:paired-capture` ignores one level.

<a id="113"></a>

## #113 — The page slot stands on the device grid under a translated ancestor

Chrome composites the slot's layer at whatever fraction of a pixel a translated ancestor leaves, while the scene draws its copy on the device grid. So both bindings give the slot an inline `translate` that moves the summed translation onto whole device pixels (`surfacePageSlotDeviceGrid.ts`). `pageStyle` cannot set `translate`. A transform that rotates, scales or skews gets no offset, because no translation puts that layer on the grid.

The offset is read again when the style or class of the slot or an ancestor changes, when an animation or transition starts on one, when one resizes, and when the display density changes. It is read every frame only while an animation runs on a transformed element, because reading every frame woke an idle page 60 times a second. A Web Animations animation started where none was running is missed until the next of those events. So is a transform that a pseudo-class or a stylesheet change sets with no transition. One microtask writes every queued offset, because a write between two reads makes the second read lay the page out again.

Two more places round from the same origin. A `/gpu` lifting copy rounds its selection's line boxes from the canvas child that holds it (#96). The slot's size comes from the box's own CSS, not from its rect (`boxInHostSpace`): a size divided out of a rect carries float error, and lost a form's bottom border row.

One difference remains. Under a 0.3 px shift, a snapDOM copy can differ on one glyph while a field has focus or text is selected. Chrome draws that glyph differently in the fixed box that holds the live content, and `probe:ride-glyph` reproduces it without Munari. Moving that box in other ways did not help. A sibling box with the slot's geometry draws it exactly on that page, but would add a positioned box and a stacking context to every Surface.

`gate:handoff-fidelity` runs the `translated-quarter` and `translated-inexact` layouts, with the faults `page-grid`, `selection-origin` and `host-space-rect-size`.

<a id="115"></a>

## #115 — An upright logo letter crosses with no pixel changed

On `?probe=upright`, the logo's letters only translate, and `gate:handoff-fidelity` requires no differing pixel in `scene/logo-upright`. Three things make that hold:

- The letters boot in the pose the knobs set, and a hop spring lands exactly once it is within 0.001 px of rest (`logoMotion.ts`). A decaying spring never reaches zero, so the scene's `tilt === 0` stayed false and it skipped the device-grid offset.
- The material discards only below `ALPHA_DISCARD_FLOOR`, half an 8-bit level (#119). A 0.004 floor dropped edge pixels the page draws at 1/255.
- The scene computes the slot's offset (#113) itself, from the hop and float the page writes in that frame (`logoPaintLaw.ts`). The library writes its offset in a microtask, so reading it could place a letter from the previous frame.

The case runs on HTML-in-canvas only, because snapDOM draws the first letter's antialiasing two ways from run to run. It does not cover a letter that moves at the handoff, or a translated ancestor above the word. The faults are `logo-boot-lean`, `logo-edge-alpha` and `page-grid`, and `logoLaw.test.ts` checks the spring's landing.

<a id="96"></a>

## #96 — A `/gpu` lifting copy shows the selection as Chrome paints it

A document has one selection, anchored to the live nodes, and `cloneNode` copies none of it. While the lifting copy stands in for the live content on HTML-in-canvas, `surfaceSelectionCopy.ts` draws the selection on it in three parts:

- A CSS Custom Highlight over the same ranges paints the font box. When a selection starts inside a word, a preceding glyph can extend into the selection. Chrome paints that ink before the native selection background but after a Custom Highlight background. A lower-priority highlight paints the prefix with a zero-offset shadow to preserve that order without splitting the shaped text. Text with an existing shadow or a separate fill keeps its own paint.
- Background layers on each line's block paint the strips above and below it, because Chrome's selection covers the whole line box. Two empty inline spans measure that box. Inline-blocks were rejected, because they add a line-break opportunity.
- A line the selection continues past ends in a column as wide as the font's space advance, rounded down to 1/64 device px as Chrome does. A `tab-size: 64` tab measures 64 of them, because a box that holds one rounds up. A shaped space is narrower in some fonts. The part of the column past the block's border box, where a background is clipped, is a box in an overlay.

Edges round to device pixels from the origin of the nearest box with `will-change: transform`, or of the page, as Chrome's do. Rounding from the block or the nearest positioned ancestor drew edges one device pixel off. Each layer is an SVG, because a `linear-gradient` or `image()` dithers. Chrome 159 paints no SVG background under half a CSS px on a side, so the SVG is larger than its box and fills only the box's share.

The mirror runs when a lift starts with a selection and on each content change while lifting. It took a median 2.9 ms and at most 12.5 ms (m2, Chrome 159, 2026-12-07).

A transformed ancestor without `will-change` is unmeasured, because its text already differs from native. `probe:selection-copy` compares the copy with native selection. #98 and #120 bound what still differs.

<a id="110"></a>

## #110 — A `/gpu` lifting copy shows a text field's selection as Chrome paints it

A focused field keeps its selection in its own shadow tree, which no Range or Highlight reaches, and the copy is never focused. Chrome also paints the whole value of an unfocused field that a document selection contains. So `surfaceFieldSelection.ts` lays the value out in a hidden element with the field's text styles, and draws its line boxes as background layers under the copy's text.

A field at its native appearance is left undrawn, because a background layer changes how Chrome draws its border. A field counts as native when its `appearance` is not `none` and its background and borders match an unstyled field of the same type. That unstyled field sits in a private closed shadow root, where a page rule such as `input { border: 1px solid }` cannot reach it (`nativeAppearance.ts`).

A scrolled textarea still differs on up to 61 px by more than 4 levels, and `fieldCases.mjs` bounds each such case. `probe:selection-copy` checks the fields, and `gate:handoff-fidelity` the flight card's note and card-selection steps, with the fault `field-selection`.

A snapDOM copy draws its selection in the capture (#91).
