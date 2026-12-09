# Decisions: what a handoff keeps identical on screen

Rules for keeping the page and the scene's copy pixel-identical across a handoff. The differences gate:handoff-fidelity accepts where Chrome's own paint leaves no way to match are in [fidelity-tolerances.md](fidelity-tolerances.md). Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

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

Chrome's selection matches edges rounded to device pixels from the origin of the nearest box with `will-change: transform`, or of the page when there is none. The copy rounds each edge from that origin. Each layer is a solid SVG, because a `linear-gradient` dithers.

Measured 2026-12-09 with probe:selection-copy and gate:handoff-fidelity. Rounding from the block's own origin drew the flight card's "On time" line-end column one device pixel past native at DPR 1, 20 px at 76 levels. In the probe it failed 12 of 18 cases that put a block at a sub-pixel offset inside its layer. Rounding from the nearest positioned ancestor failed 5 of the 6 cases with a positioned box at a sub-pixel offset. Rounding from the page failed all 12 cases that move the fixture by a sub-pixel, by up to 4,543 px. Only these origins were measured. A transformed ancestor without `will-change` was not, because its text differs from native by up to 38 levels on main too.

Measured 2026-12-07 in Chrome on an Apple M2 with probe:selection-copy, over six fonts and colours, four sub-pixel phases, and DPR 1 and 2:

- 38 of 48 cases matched native selection exactly. Seven differed by 1 or 2 px at 3 or 4 levels, in the first or last selected device column. In three monospace cases the copy changed 1 or 2 px of unselected glyph ink left of the line start, by up to 16 levels, where native leaves it as it is.
- In gate:handoff-fidelity, the `/gpu` selection rows went from 12 failing, by up to 8,612 px at 76 levels, to 6 failing. Each of the 6 is a DPR 1 native row that differs by 2 px at 3 levels in the first selected column. #98 accepts those pixels.
- Mirroring the selection took a median 2.9 ms and at most 12.5 ms. It runs when a lift starts with a selection and on each content change while lifting. Without a selection it returns before measuring.

A snapDOM copy draws no selection (#91).

<a id="110"></a>

## #110 — A `/gpu` lifting copy shows a text field's selection as Chrome paints it

While the `/gpu` lifting copy stands in for the live content, it shows a text field's selection too. A focused field keeps its selection in its UA shadow tree, which no Range or Highlight reaches, and the copy is never focused. Chrome also paints the whole value of an unfocused text field that a document selection contains, with a space-wide column after it, as at a line end (#96). `surfaceFieldSelection.ts` lays the value out in a hidden element with the field's text styles. Its line boxes become background layers on the copy's field, under the field's text, rounded from the same origin as #96.

A field at its native appearance is left undrawn, as before this rule. A background layer changes how Chrome draws such a field's border: on an input, 1,140 to 1,152 px at DPR 1 and 4,568 to 4,600 px at DPR 2, up to 222 levels; on a textarea, 16 and 60 px, up to 137 levels; none of it inside the content box (probe:selection-copy with native fields drawn). A field counts as native when its `appearance` is not `none` and its background and borders match an unstyled field of the same type in the same document. A rule that styles every field, such as `input { border: 1px solid }`, styles that unstyled field too. A field styled only by such a rule therefore counts as native, and its selection is not drawn.

Measured 2026-12-09 in Chrome 159 on an Apple M2 Pro:

- probe:selection-copy has 106 field cases over DPR 1 and 2. Of the 82 author-styled text field cases, 79 match native selection exactly. A document selection across a textarea at one sub-pixel phase differs on 4 px by up to 9 levels. A scrolled textarea at a held-out phase differs on 808 px at DPR 1 and 1,483 px at DPR 2, all but 20 and 61 of them by 4 levels or less, at most 26. Without this rule the copy draws none of these selections, 604 to 32,805 px off native. The 18 native-appearance cases stay undrawn and differ from native exactly as they do without this rule, on 1,018 to 29,655 px at up to 76 levels. The probe reports the field cases and asserts none of them.
- gate:handoff-fidelity lifts gpu-studio's flight card with its note field focused and selected (the note step), and with a document selection across the card (the card-selection step). All 24 handoffs pass. Without this rule the 4 native page-to-scene handoffs fail at 72 levels, on 9,249 and 9,329 px at DPR 1 and 36,447 and 36,720 px at DPR 2.
- The fault `field-selection` removes the field drawing. It fails the same 4 handoffs by the same pixel counts.
- Mirroring a document selection across a field took a median 4.6 ms against 2.7 ms without this rule (48 calls each). A focused field's selection took a median 3.9 ms and at most 21.9 ms, where the copy without this rule returned at once. The deferred `gpuSurface` chunk grows 1,370 bytes gzip, and its loaded entry 1 byte.

A snapDOM copy draws no selection (#91).
