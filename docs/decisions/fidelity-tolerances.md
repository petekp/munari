# Decisions: the differences the fidelity checks accept

Where Chrome's own paint leaves no way for the page and the scene's copy to match, `gate:handoff-fidelity` and `probe:selection-copy` accept a bounded difference. [fidelity.md](fidelity.md) has the rules that keep a handoff identical. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

Everywhere else the tolerance is zero. Pete accepted each of the gate's bounds, #92 to #106, for the content named here. Raising one or adding content needs his yes and a new measurement.

The gate finds its excepted pixels from the page's own geometry, read at each hold change, and never from where the frames differ. Content the scene took keeps the box it had on the page. The report counts the excepted pixels. `pixelJudge.test.ts` checks the bounds of #92 to #104 and `allowance.test.ts` that of #106. Each rule names the deliberate faults that must still fail. All measurements are from Chrome 159 on macOS on an Apple M2.

<a id="92"></a>

## #92 — One level on a rounded edge's antialiasing

A pixel may change by one level per channel where the arc of a rounded edge inside a Surface passes within 0.485 device px of it. The page and the scene antialias an arc one level apart, even for a plain card with no outline or shadow.

The edges come from the page's CSS: border box, inner border edge, both outline edges, and each box-shadow without blur. The gate does not ask the library, so a library that masks other corners still fails. Straight edges and transformed elements get no exception. 0.485 px is the farthest Chrome's antialiasing reached from the ideal arc in `probe:arc-reach` (2026-12-06).

Faults: `corner-shade` and `interior-shade`.

<a id="93"></a>

## #93 — One level on content Chrome moves into a focused field's caret layer

While a text field has focus, content painted after it may change by one level per channel. Chrome gives the caret its own compositor layer and moves later content into an overlap layer, whose edges can come out one level apart (platform.md #42). A capture has no such layer.

The gate excepts the field's focus ring and the ink box of every element after the field in tree order, inside the field's nearest stacking context. The field's own interior and canvas content get no exception. The boxes can be wider than Chrome's layer. When a hold blurs the field, as an exclusive `ElementSurface`'s does (#125), the boxes from the frame before stand.

Faults: `caret-shade` and `interior-shade`.

The [form fixture](../../instruments/gpu-runtime/captureFidelityForm.tsx) in `gate:gpu` gives the input its own stacking context with `isolation: isolate`. This keeps the note below the field out of the caret's overlap layer. On Chrome 159 at 2× on the M2, focus alone changed one note pixel by one level. The same focused form with isolation matched the captured image exactly.

The [form comparison](../../instruments/gpu-runtime/captureFidelityCheck.mjs) requires every decoded RGBA value to match at 1× and 2×, including the focus ring and fractional placements. The contrast check only verifies that the deliberate cover and shift are visible. The separate `gate:handoff-fidelity` fixture still exercises unisolated inputs under #93.

<a id="98"></a>

## #98 — Four levels on a selected line's first and last device column

A pixel in the first or last selected device column of a line may change by up to four levels per channel, the largest gap measured (2026-12-07). The `/gpu` lifting copy matches Chrome's selection except at that edge (#96), and no DOM change in the copy is known to close the gap.

The columns come from the selection's client rects, over the rows of the font box. The strips above and below it, and the column that ends a continued line, get no exception. `probe:selection-copy` applies the same rule (`selectionEdge.ts`).

Fault: `selection-edge`.

<a id="100"></a>

## #100 — One level on a scaled image a case names

An image that a case names in `scaled` may change by one level per channel while it draws at another size than its natural one. Chrome resamples a scaled image once for the page and again for the capture. At natural size every gallery handoff matched. Only the gallery's photographs are named, and only with `object-fit: cover` or `fill`.

Faults: `image-shade` and `interior-shade`.

<a id="101"></a>

## #101 — The clock's rounding on content a linear translation moves

Content that a running animation translates at a constant speed may change by as many levels as 0.1 ms of its travel can move an edge. Declarative motion is paused and rewound by `document.timeline` readings (#66), which Chrome rounds to 0.1 ms on a page without cross-origin isolation. A pose one frame ahead or behind still fails.

An animation counts only when its timing and keyframes are linear and every keyframe is a pure translation in px. One that does not count leaves its target with no exception. The area is the target's ink box, swept one 60 Hz frame each way (`movingInk.ts`).

Fault: `motion-frame`.

<a id="104"></a>

## #104 — Two levels on rotated or scaled content a case names

Content that a case names in `transformed` may change by up to two levels per channel while it or an ancestor rotates or scales. Chrome rasterizes the transformed content once for the page and again for the capture, and nothing independent says which is right. The logo names its letters, and the postcard its stamp. The boxes are bounding rectangles, so a one- or two-level change anywhere inside them passes.

The logo's two lifts at device scale 2 still fail on some runs, at 3 or 4 levels on up to 16 px (2026-12-08).

Faults: `transformed-shade` and `logo-dodge`.

<a id="106"></a>

## #106 — One pixel on Genie's snapDOM landing at device scale 2

On the snapDOM engine at device scale 2, the second landing of Genie's minimize step may differ at one pixel by up to 19 levels. Chrome rasters that pixel of a pattern stroke differently when snapDOM's SVG is decoded as an image (platform.md #48).

This allowance is not found from geometry. The case declares it in `allowed` (`cases.mjs`), with the engine, the scale, the landing, the pixel count and the levels, and `allowance.ts` judges it. The first landing is left out because it draws no window.

`allowance.test.ts` fails a second pixel, a twentieth level and the first landing. Fault: `interior-shade`.

<a id="120"></a>

## #120 — `probe:selection-copy` accepts the glyph ink Chrome's highlight painting clips

The lifting copy paints the selection with a Custom Highlight (#96). Chrome clips the glyph ink in each text fragment a highlight touches, and a document selection does not (platform.md #50). So the copy can lose ink that native selection keeps.

The probe accepts a pixel only when native shows it exactly as the unselected content does, and the copy shows it exactly as Chrome paints that content under a highlight with no style. It takes both screenshots itself. A case may have one such pixel per unit of device scale, each off by at most 16 levels, the most the clip changed on 2026-12-11.

The case `mono-from-line-2` selects from the second line, so no highlight touches the first line and its ink must match native. Faults: `copy-clip` and `no-highlight-clip`.
