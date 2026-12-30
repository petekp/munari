# Decisions: the caret and selection in a scene

How a scene shows the caret and selected text when the capture engine draws neither, how a press places them, and how presses are counted. [fidelity.md](fidelity.md) says what a handoff keeps identical. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="91"></a>

## #91 — A snapDOM copy shows the page's selection

snapDOM redraws an element from its DOM and computed styles, and a selection is in neither. So the source reads the selection as boxes (`textSelection.ts`, `selectionBoxes.ts`), and the snapDOM adapter draws them in the clone (`snapdomSelection.ts`). It covers document text, a focused text field, and in Chrome and Safari a text field that a document selection holds whole.

Each browser fills a different box. Chrome fills the line box and adds a column as wide as a space where the selection goes on past the line. Firefox fills each run's font box. Safari fills from the bottom of the line above, out to the edge of the box that holds the text.

The boxes of one block are one background picture under its text. It is added in snapDOM's `beforeRender`, because snapDOM writes a block's own background after its `afterClone` hook and a picture added before that was lost.

Adding that background directly to a native field changes its border. In the detached SVG, a second copy paints only the selected rectangles. CSS anchors align its four edges with the field underneath, which keeps its native border and focus ring. Each field in a document selection gets its own anchor. The last field adds a space only when the selection continues into the next text.

A changed selection takes a full capture. A drag captures at most every 110 ms and rests after each capture for as long as it took. A selection elsewhere on the page captures nothing. The drawing code loads with the first selection, and a capture waits at most 100 ms for it.

Two other ways were rejected. A CSS Custom Highlight and snapDOM's own `captureSelection` both paint only the font box.

A copy does not show:

- a selection in a native field without CSS anchor positioning and masking, or in an email or number field;
- a highlight past the edge of a block with a border, a border image or clipped overflow, or under an inline child with its own background;
- vertical text, text under a transform inside the source, and document text in a source that is itself turned;
- a `::selection` rule with a transparent background, which gets the browser's own color;
- a selected image, and the grey of a selection in an inactive window;
- white text in a selected field in Firefox, and the fill between blocks in Safari;
- any selection in an `ElementSurface` or `useElementCapture` copy.

On macOS, [Chrome paints the default selection](https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/core/highlight/highlight_style_utils.cc#L183-L197) with the platform color on the page and CSS `Highlight` in a readable canvas. On Chrome 159, dark `Highlight` stayed at `rgba(179, 215, 255, 0.8)` when the Mac highlight preference changed. Chrome 162.0.8243.0 reported `rgba(63, 99, 139, 0.8)` for the same preferences. Light `SelectedItem` followed the preference on both builds.

For that dark palette, Munari reads `SelectedItem` on a private light element. The measured custom highlights shifted each sRGB channel from the range 179–255 down by 116 at 80% opacity. Red, yellow, purple and neutral presets have separate measured values in `selectionColors.ts`. A custom color can share a preset’s light RGB and have a different dark RGB. Munari chooses the preset in that case. The [macOS comparison](../../instruments/selection-copy/nativePalette.mjs) checks graphite against a custom gray and red against a custom pink. Recheck the preset choice when CSS can distinguish those pairs. Forced colors keep the browser’s fill.

HTML-in-canvas supplies the fill on the capture frame so descendants can override it. The page keeps its own selection. The frame uses the scheme at the start of a selection inside it. This cannot reproduce multiple default colors in one selection or a range starting outside the source.

snapDOM and the [lifting copy](fidelity.md#96) read the colors directly. `createSelectionColorReader` on `/advanced` caches each scheme for one capture. An explicit `::selection` background takes precedence when it is nontransparent and differs from the element’s background.

`gate:handoff-fidelity` compares the highlight on every step that selects text, and `gate:input-regions` checks that nothing is left in the store. The [lifecycle probe](../../instruments/api-instance/README.md#visual-continuity-during-gpu-loss) compares a selected native input through an ordinary handoff, GPU loss and renderer replacement.

<a id="140"></a>

## #140 — A source that rasterizes a copy draws the caret on its store

snapDOM's copy of a focused field holds no caret. The source draws one on its store after each raster, in the field's `caret-color`, and keeps the pixels under it. So a blink costs one texture upload and no capture. The paint count, receipt and frame generation do not change, and `DomTextureSource.retouches` counts these changes for the uploaders. An HTML-in-canvas source has none, because Chrome paints its caret.

The scene shows a caret only where the page does: none for a selected range, a transparent `caret-color`, a disabled field or a window without focus. It blinks 500 ms on and 500 ms off, Chrome's default, because a page cannot read the user's setting. A read-only field's caret does not blink. A blink is timed only after a draw has shown the last one on a visible canvas, so an unseen Surface runs no timer.

A page script cannot measure a field's text, so the source lays it out again in a closed shadow root, where no observer sees it and no page rule changes it. Its host stays on the page while any source has a caret or a selection. Adding and removing it at each read made snapDOM read every style again. A password is laid out as stand-in letters.

While a typed letter waits for its capture, the caret stays beside the last letter shown. Text that a script sets is not captured by itself (#64), so the caret stays by the old text until the next capture.

A capture for each blink was rejected for its cost. A caret mesh over the Surface was rejected because every material and pose would need a second draw.

No caret shows under a perspective tilt on the page, or in an `ElementSurface` or `useElementCapture` copy. Browsers withhold the caret's place in email and number fields, so those show one only while empty or in an email field typed from empty. A caret that other page content covers is still drawn.

`gate:input-regions` and `probe:texture-uploads` check this.

<a id="141"></a>

## #141 — A relayed press selects the text a real press selects

A relayed press places the caret. A drag, a repeated press or Shift selects text as the page does in that browser. Two presses take a word and three a line or paragraph, and a drag after them grows by the same unit. On the native route the browser does this itself.

`textPoint.ts` finds the character from the layout: the nearest line of the text's client rectangles, then the nearest character on it. A field's text is laid out in the private root of #140, which is held for the whole press. A prevented `pointerdown`, `mousedown` or `selectstart` selects nothing, and `user-select` is honored. A press in a text field sends no `selectstart`. The code loads when a pointer first comes over relayed content. A press made before it arrives is placed when it does.

A press on a box that lies over the text takes no place in that text, as on the page (`coveredText.ts`). Such a box is a positioned `::before` or `::after`, often there to enlarge a control's press area, or a positioned element or `svg` with no text. The caret goes beside the element's text, into the empty element, or beside the picture in it. So a drag along a label covered by its `::before` selects nothing, and one that leaves the label selects what the page selects.

A press on an `img`, `canvas` or `video` outside editable text leaves the selection as it is, and a drag from it selects nothing.

The relay follows the browser it runs in:

- On macOS, Chrome and Safari give a mouse selection no direction, and a shift-press moves its nearer end. Firefox and Chrome on Linux keep the starting end.
- On macOS a drag above the lines selects to the start of the text, and one below them to its end.
- A triple press takes the line break after the line, except in Firefox.
- A double tap takes a word only in editable text.
- A press on a covering `::after` goes to the end of the text in Chrome and to its start in Safari. In Firefox a press on a covering `::before` or `::after`, or on an `svg`, selects nothing.

`document.caretPositionFromPoint` was rejected. It answers for the canvas on top, and reaching the content meant writing `pointer-events` on the app's elements during each press.

Limits:

- A drag that ends off the text, or on unselectable text, can select more or less than on the page. In right-to-left text a drag ends at another character.
- A shift-press in a Surface that does not hold the selection starts a new one.
- A field that scrolls does not scroll during a drag.
- A right press selects no word, and a double press on a disabled field selects nothing.
- A number or email field takes focus and no caret position.
- In Firefox a double press on a space selects the space.
- In Safari a double press on a covering box also takes the last word before the element. The relay takes only the element's first word.
- A covering box on a card that is rotated, or a box with its own `rotate`, `scale` or `translate` property, is placed as if it were not.
- In Firefox a press on an undraggable `img` or on a `video` places a caret beside it on the page, and none in the scene.
- Windows, physical touch and pens are unmeasured.

`forwardPressText.test.ts` and the `press-text` case of `probe:api-regressions` check this, with the faults `press-places-nothing` and `drag-changes-page`.

<a id="142"></a>

## #142 — A relayed press carries the count of the real press

A relayed press sends its click count, `detail`, on `mousedown`, `mouseup` and `click`, and the second press in a row sends a `dblclick`. The count follows the page:

- It does not depend on the element. A press and release on different elements send the `click` and `dblclick` to their common ancestor.
- Preventing an event changes no count.
- Each mouse button counts alone, and only the primary one sends a `dblclick`.
- A mouse press repeats within 500 ms and less than 5 px. A page cannot read the system's own setting.
- A tap repeats within 400 ms of the last release and 20 px of the last tap. A finger that slides more than 15 px ends the count, and it restarts after three taps.
- A press on a disabled control is counted.

`pressCount.ts` keeps the only count. It listens at `window` capture, because each binding's pointer gate stops the presses it claims at `document` capture. The relay cannot read the browser's count, because `/gpu` gets no real `mousedown` (#132). Presses on the page count too, so a Surface that lifts between two presses still hears the double click.

Limits:

- A press made by calling `forwardPointer` with no real pointer behind it counts as 1.
- The relay sends `click` and `dblclick` in one step, so React state set by the first may not have rendered.
- The canvas also gets its own `dblclick`, which a mesh's `onDoubleClick` needs. `isRelayed` tells them apart.
- The `click` that a label sends to its control has `detail` 0.
- The relay sends no `auxclick` and no `contextmenu`.

`forwardPressCount.test.ts` and the `press-count` cases of `probe:api-regressions` check this, with the faults `no-dblclick` and `count-stays-one`.
