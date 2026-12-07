# Decisions: what a handoff keeps identical on screen

Rules for keeping the page and the scene's copy pixel-identical across a handoff, and the differences gate:handoff-fidelity accepts where Chrome's own paint leaves no way to match. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="89"></a>

## #89 — The page paints a held Surface's text the way its copy does

A Surface's page slot carries `will-change: transform` in both bindings: `buildSurfaceSlotStyle` for `/gpu`, and `useBodyColor` for the root binding's `Surface.HTML` page element. The layer makes Chrome paint the slot's text with grayscale antialiasing, the only kind a canvas copy can hold (platform.md #41). Without it, Chrome on Linux paints page text with LCD subpixel antialiasing, and every handoff changed every glyph's edges. `pageStyle` cannot set `will-change`.

The layer also makes the slot a stacking context and the containing block for `position: fixed` descendants (authoring.md, "The page slot is a layer"). `probe:page-layer-cost` prices it on m2 (Chrome 159, scale 2, 6 paired blocks, 2026-12-05). Each layer adds its slot's area, 141,600 device px for a 236 × 150 px card; memory dumps did not resolve a change in tile or GPU memory. The renderer's compositor thread spends about 7 µs more per Surface on each scrolled frame: 0.36 to 0.39 ms with 50 Surfaces, in all 6 pairs of each of three runs. The main thread's cost at 50 measured −0.05 to +0.16 ms across those runs. The 95th-percentile frame interval stayed at 16.7–16.8 ms.

An inline slot (`as="span"`) is an inline-block. Chrome gives a `display: inline` box no layer for the hint, and on macOS the inline slot's page text then drew 1,137 of 41,168 pixels off its scene copy in `gate:gpu`. The page slot carries `data-munari-page`, and the library stylesheet sets `display: inline-block` on a span slot that is not `hidden`. A reflowed slot's inline `display: none` still wins.

On Linux the layer's text and the ride's canvas copy can round a channel one step apart where the content is scaled. On the scaled postcard, `gate:paired-capture` measured 2 pixels one step apart between the page and the held frame (CI and a matching container, Chrome 158, 2026-12-05); m2 measured none. Its pixel distance ignores a channel difference of one step. An early commit still changes 754 pixels by more than one step, up to 155.

<a id="91"></a>

## #91 — A snapDOM copy draws no selection highlight

A copy that snapDOM rasterizes shows the selected text without Chrome's selection highlight, on both entries and in both directions of a handoff. snapDOM paints neither `::selection` nor a CSS Custom Highlight, so it would lose the font-box part of the stand-in that an HTML-in-canvas copy draws (#96). Measured 2026-12-05 on an Apple M2 in Chrome 159, with the note paragraph of gate:handoff-fidelity's fixture selected:

- The handoff without the highlight differed by 2,115 px at DPR 1 and 7,972 px at DPR 2, at most 76 levels per channel.
- A CSS Custom Highlight over the same range paints only the text's content area. Chrome's selection covers the line box, so the stand-in was 199 to 1,496 px off at DPR 1 and 397 to 5,236 px off at DPR 2.
- A span with `background: Highlight` matched only for Helvetica at `line-height: normal`. For system-ui, Georgia and -apple-system it moved the glyphs, by up to 203 levels.

An approximate highlight would still be a wrong frame, and it would rewrite the DOM on every capture, so the copy draws none.

gate:handoff-fidelity excepts exactly this difference, on snapDOM rows of the fixture's selection step. The page frame before the selection step's lift shows the page with the selection, and the page frame before the plain step's lift shows it without. The highlight's pixels are those where the two differ. On them, a lift may show the page without the selection where its reference shows the page with it, and a landing must show the page with it. Any other difference still fails, such as text that moved in the copy or a landed page that lost its selection. A selection step whose page shows no selection before the lift fails too, since it leaves nothing to except.


<a id="96"></a>

## #96 — A lifting copy that HTML-in-canvas draws shows the selection as Chrome paints it

While the `/gpu` lifting copy stands in for the live content, it shows the live content's selection. A document holds one selection, anchored to the live nodes, and `cloneNode` copies none of it. `surfaceSelectionCopy.ts` draws it on the copy in three parts:

- A CSS Custom Highlight over the same ranges paints the font box: the text, the translucent selection colour over it, then the text again.
- Chrome's selection covers the line box. Background layers of each line's block paint the strips above and below the font box. Two empty inline spans with `font-size: 0`, `line-height: 0` and `vertical-align: top` or `bottom` measure the line box. Zero-size inline-blocks add a line-break opportunity: in Georgia they drew the third line's strips over the second line, 1,732 px off native at DPR 1.
- A line the selection continues past ends in a column as wide as the font's space advance. A tab with `tab-size: 1` measures that advance. A shaped space is 0.33 px narrower in 600-weight 16 px system-ui. It missed 17 of 148 line ends by a device pixel, and every system-ui case of the probe by 23 to 45 px. The column's part inside the block is a background layer. The part past the block's border box, where a background is clipped, is a box in an overlay after the copy.

Each edge rounds to device pixels from the block's origin. Each layer is a solid SVG, because a `linear-gradient` dithers.

Measured 2026-12-07 in Chrome on an Apple M2 with probe:selection-copy, over six fonts and colours, four sub-pixel phases, and DPR 1 and 2:

- 38 of 48 cases matched native selection exactly. Seven differed by 1 or 2 px at 3 or 4 levels, in the first or last selected device column. In three monospace cases the copy changed 1 or 2 px of unselected glyph ink left of the line start, by up to 16 levels, where native leaves it as it is.
- In gate:handoff-fidelity, the `/gpu` selection rows went from 12 failing, by up to 8,612 px at 76 levels, to 6 failing. Each of the 6 is a DPR 1 native row that differs by 2 px at 3 levels in the first selected column. #98 accepts those pixels.
- Mirroring the selection took a median 2.9 ms and at most 12.5 ms. It runs when a lift starts with a selection and on each content change while lifting. Without a selection it returns before measuring.

A snapDOM copy draws no selection (#91).


<a id="92"></a>

## #92 — gate:handoff-fidelity accepts one shade on a rounded edge's antialiasing

A handoff may change a pixel by one level per channel where the arc of a rounded edge inside a Surface passes through or near that pixel. Pete accepted one shade on antialiased rounded edges, including the corners of buttons, inputs and focus rings, on 2026-12-06. Everywhere else the gate keeps zero tolerance, and on those pixels a change of two levels or more still fails.

The page and the scene antialias a rounded edge differently, and no capture path closes the last level. Measured 2026-12-05 on an Apple M2 in Chrome 159:

- A rounded card with no outline or shadow, drawn by the default material's code in a standalone page, differed from the page by one level on 56 antialiased edge pixels at DPR 1 and 40 at DPR 2. With an outline or shadow drawn too, rounded antialiased pixels still differed by one level, on 0 to 296 px per case. So chrome does not cause it: the page and the scene antialias the arc one level apart (handoff-residuals report, round 7; probe in `instruments/outer-chrome-spike/` on branch `outer-chrome-spike`).
- In gate:handoff-fidelity, `scene/controls` differed by one level on 21 px at DPR 1 and 9 px at DPR 2, on both engines, at fa0a85cf.

The gate finds these pixels from geometry, never from where the frames differ. At each hold change it reads the page's own CSS for each Surface holder and every element inside it. Each rounded element contributes its border box, its inner border edge, both edges of its outline, and each box-shadow drawn without blur. It does not ask the library, so a library that masks other corners still fails. A transformed element gets no exception. A device pixel is on the ramp when, inside a corner's quadrant, its square comes within 0.485 device px of that corner's ideal arc. Straight edges are not covered.

The 0.485 px is the farthest Chrome's antialiasing reached past or short of the ideal arc in `npm run probe:arc-reach`. The probe draws black fills, 1 px borders and 2 px outlines on white at radii 4, 12 and 28 px and quarter-pixel offsets, at DPR 1 and 2 (Chrome 159, Apple M2, 2026-12-06). Outward reach was 0.449 to 0.480 px and inward reach 0 to 0.485 px. Without the widening, `scene/controls` at DPR 2 shaded a pixel whose square lies 0.03 device px outside the arc of its 28.015 px corner, and the gate failed it. The report counts the excepted pixels. Two deliberate faults guard the scope: `corner-shade` moves the pixels the scene draws partly covered by two levels and `interior-shade` moves its fully covered pixels by one, and the gate must fail both. Each fault moves a channel toward the middle of its range, darker at or above half its alpha and lighter below. The home page's seam form has a #000 border, so at DPR 2 its partly covered pixels are black, and a darkening fault left all four DPR 2 handoffs at 0 px (m2, 2026-12-07). The faults also rewrite compiled materials where a manifest becomes a shader module, so a scene that draws with one is judged on its own steps.

A corner the capture carries is drawn with the capture's own coverage, so it has no shade to accept. `measureSurfaceChrome` reports `cornersCarried` when no element above the rounded one paints inside the box. Then the capture's alpha outside the arc is the page's own antialiasing. Every mask site takes the larger of the analytic mask and that alpha: the default material on both entries, the finishes, `useSurfaceNodes().radiusMask()`, and `surfaceCornerMask` in the `munari compile` builder. The /gpu default once cut every corner with the analytic mask. On one arc pixel it covered 0.80 where Chrome covered about 0.845. A 1 px #111 border at a 6 px corner then drew up to 16 levels lighter than the page. The fixture's `rounded-dark` row on /gpu differed on 24 px at delta 15 at DPR 1 and 32 px at delta 3 at DPR 2. The home page's seam differed on 14 to 24 px at delta 16. With the capture's alpha, both differ on 0 px, on both entries, both engines and both scales, and `corner-shade` fails every `rounded-dark` handoff (m2, 2026-12-07). The `rounded` row's #d4d4d4 border at 12 px hid the error, so `rounded-dark` fits the Surface to the form, where the /gpu chrome walk reaches the form's corners.

Where an element above the rounded one paints inside the box, the capture is opaque outside the arc and the mask still cuts there. A magenta backdrop around the same form differed on the same 168 px at delta 255 at DPR 2 before and after the change.


<a id="93"></a>

## #93 — gate:handoff-fidelity accepts one shade on content Chrome moves into a focused field's caret layer

While a text field has focus, a handoff may change a pixel by one level per channel on content Chrome paints into the caret's overlap layer. Pete accepted that one shade on 2026-12-06. Everywhere else, including the focused field's own interior, the gate keeps zero tolerance, and on those pixels a change of two levels or more still fails.

Chrome gives a focused field's caret its own compositor layer and moves the content painted after it into an overlap layer, whose antialiased edges can come out one level apart from the same page unfocused (platform.md #42). A capture is painted without compositor layers, so neither engine's scene copy has that layer. In gate:handoff-fidelity at cfe2749d, before this exception, the native focus handoffs of the `offset-half` layout at DPR 2 failed by 1 px at delta 1.

The gate finds these pixels from geometry, never from where the frames differ. At each hold change, while a text field has focus, it records the field's focus ring and the ink box (border box plus outline and box-shadow reach) of every element after the field in tree order inside the field's nearest stacking context. Content inside a canvas is left out, since Chrome composites a canvas as its own layer. A field the library moved into the scene keeps the boxes it had on the page.

Chrome's own layer tree was compared with the rule (Chrome 159, Apple M2, DPR 2, 2026-12-06). On three bare pages and on both fixture entries, the union of the recorded boxes contained the overlap layer's bounding rectangle, except for the field's interior. The field's interior is inside the layer's bounds but is not excepted, so any shade the layer gives it still fails. In the fixture the layer's bounds were 54 to 366 by 75.5 to 209 CSS px: the email field's ring, the name field, the save button and the note. The line below the Surface lies outside the field's stacking context and stayed out of the layer. The comparison covers bounding rectangles only, not which pixels the layer draws.

The boxes can be wider than the layer. A block's box spans its full width while its ink may not: on a bare page the layer ended at 213.5 CSS px and the rule reached 780. A later positioned box far from the field stayed in the page's own layer but is recorded. Tree order stands in for paint order, so a positioned field or out-of-order positioned content can make the boxes wider or narrower than the layer; narrower only adds failures.

On the `whole` layout the recorded boxes cover 19,740 device px at DPR 1 and 79,149 at DPR 2, and each focus handoff had 0 or 1 px excepted. The report counts the excepted pixels. Two deliberate faults guard the scope. `caret-shade` moves the scene's fully covered pixels by two levels, and the gate must fail the focus step on the content after the field. `interior-shade` moves them by one level, and the gate must fail the focus step on pixels outside that content and off any corner ramp. On the snapDOM focus steps that already fail clean, on an unrelated pixel, neither fault can be judged.

<a id="98"></a>

## #98 — gate:handoff-fidelity accepts up to four levels on a selected line's first and last device column

A handoff may change a pixel by up to four levels per channel where the pixel lies in the first or last selected device column of a selected line. Pete accepted that on 2026-12-07. Everywhere else the gate keeps zero tolerance, and on those columns a change of five levels or more still fails.

The /gpu lifting copy draws the selection as Chrome paints it (#96) except at the selection's edge. In gate:handoff-fidelity at d3c8b80f, every native DPR 1 selection lift on the fixture failed by 2 px at 3 levels. The pixels sat in the column that holds the selection's first edge, inside the font box: column 87 for an edge at 87.375 device px on the `whole` layout (Chrome 159 on an Apple M2, 2026-12-07). probe:selection-copy found the same class at the first or last selected column in 7 of 48 cases, at 3 or 4 levels. In the six it compared with a page that has no selection, native and the copy both changed those pixels by 73 to 177 levels and landed 3 or 4 apart. No DOM change in the copy is known to close the gap.

The gate finds these columns from geometry, never from where the frames differ. At each hold change it records the document selection's Range client rects inside the Surface holders, and selected content the scene took keeps the rects it had on the page. Rects whose vertical centres fall inside each other's height form one line. A line's edge columns are the device column its left edge falls in and the one its right edge falls in, over the rows of its rects. The rects cover the selected characters' font box. So the strips Chrome paints above and below the font box, and the column that ends a line the selection continues past, get no exception. probe:selection-copy applies the same rule to its native selection (`selectionEdge.ts`).

Four levels is the largest gap measured: 3 in the gate and 3 or 4 in the probe. The report counts the excepted pixels. `pixelJudge.test.ts` fails five levels on an edge column and two levels beside it. The deliberate fault `selection-edge` draws the lifting copy's line boxes one device pixel right of native, and the gate must still fail the native /gpu selection lifts.

<a id="100"></a>

## #100 — gate:handoff-fidelity accepts one shade on a scaled image a case names

A handoff may change a pixel by one level per channel on an image that a case names in `scaled`, while the image draws at a size other than its natural size. Pete accepted one shade on the gallery's photographs on 2026-12-07. Only the gallery case names images. Everywhere else the gate keeps zero tolerance, and on those images a change of two levels or more still fails.

Chrome resamples a scaled image once when it composites the page and again when it rasters the capture, and the two results land one level apart on some pixels. A gallery card's 1280 by 720 photograph covers a 432 by 513 CSS px box, a scale of 0.71 at DPR 1 and 1.43 at DPR 2. In gate:handoff-fidelity at cab1768a, 14 of the gallery's 16 handoffs failed at delta 1: 35, 35 and 7 px at DPR 1, and 6, 61, 61 and 64 px at DPR 2, with the same pixels on both engines (m2, Chrome 159). With the photograph drawn at its natural size (`object-fit: none`), all 16 passed. The scene draws its texture exactly, so the difference lies between Chrome's two resamplings. No independent reference says which one is right.

The gate finds these pixels from geometry, never from where the frames differ. At each hold change it records the content box of each image the case's selectors match inside a Surface holder, when `object-fit` is `cover` or `fill` and the image's scale in device pixels is not 1 (`pageInk.ts`). An image the scene took keeps the box it had on the page. The box is a bounding rectangle, so a rotated image's box is wider than the image.

With the exception, all 16 gallery handoffs pass, on both engines and both scales. The report counts the excepted pixels. `pixelJudge.test.ts` fails two levels on a scaled image and one level beside it. Two deliberate faults guard the scope. `image-shade` moves the scene's fully covered pixels two levels, and must fail each gallery crossing on the photograph. `interior-shade` moves them one level, and must fail each crossing off it. Both did, on all 16 handoffs (m2, 2026-12-07). The shade faults now enter at `encodedOutput`, where every root-binding material lands its color, so they reach the gallery's refraction material. Moved there, `corner-shade`, `interior-shade` and `caret-shade` still failed every root fixture handoff they name, each of which passed clean.
