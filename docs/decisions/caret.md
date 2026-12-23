# Decisions: the caret and selection in a scene

How a scene shows the caret of a focused field, and selected text, when the capture engine draws neither, how a press in the scene places them, and how presses are counted. What a handoff keeps identical is in [fidelity.md](fidelity.md). Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="91"></a>

## #91 — A snapDOM copy shows the page's selection

snapDOM redraws an element from its DOM and computed styles, and a selection is in neither. Until this rule a copy it drew showed selected text without its highlight, in the scene and while lifting. The source now reads the selection and hands it to the rasterizer (`RasterizeOptions.selection`), and the snapDOM adapter draws it in the clone it serializes. Measuring a line of text and resolving the browser's highlight colour take an element, which goes into the closed shadow root that #140 describes, where no observer of the page sees it.

A rasterizer that can draw a selection says so with `ElementRasterizer.loadSelection`, which loads the code it draws one with. A rasterizer without it is handed no selection, and a changed selection asks it for no capture. A capture waits up to 100 ms for that code. Past that it goes ahead without the highlight, and another follows once the code is there.

`textSelection.ts` and `selectionBoxes.ts` read the selection as boxes to fill behind the text and the text that changes colour over them. It covers the document's own text, a focused text field, and in Chrome and Safari a text field that a document selection holds whole. Each browser fills a different box:

- Chrome fills the line box, or the font box where that is taller. It adds a column as wide as a space where the selection goes on past the line, and rounds each edge to the nearest device pixel.
- Firefox fills each run's font box, and the space a soft wrap hides.
- Safari fills from the bottom of the line above, out to the edge of the box that holds the text.

`snapdomSelection.ts` draws the boxes of one block as one picture, a background layer under the block's text. snapDOM 3.10.1 writes a block's own background onto the clone late, after its `afterClone` hook, so the picture is added in `beforeRender`. Added before, it was lost on a block with a gradient or an image of its own. Chrome snaps a background's box to device pixels, so the picture has the size of the snapped box. A column past the edge of a block needs a border image instead, because a background is clipped there.

A changed selection takes a full capture. A drag captures at most every 110 ms, and rests after a capture for as long as it took, so a slow capture lowers the rate instead of delaying frames. An edit beside a drag does not wait out that rest. Reading a selection of 20 paragraphs takes 2.8 ms and one of 400 takes 34 ms (m2, Chrome 159, DPR 2, 2026-12-22). A selection elsewhere on the page captures nothing. The cached picture of a field (#62) holds no selection, and a selection leaves it valid for the next letter.

What a copy still does not show:

- a selection in a control that has the browser's own look, since any background layer replaces that look;
- the part of a highlight past the edge of a block that has a border, a border image or clipped overflow;
- a highlight under an inline child that has a background of its own;
- vertical text, text under a transform of its own inside the source, and document text in a source that is itself turned;
- a `::selection` rule with a transparent background, which reads like no rule and gets the browser's own colour;
- a selection in an email or number field, whose position browsers withhold;
- a selected image, and the grey of a selection in an inactive window;
- in Firefox, the white text of a selection in a text field;
- in Safari, the fill between blocks;
- any selection in an `ElementSurface` or `useElementCapture` copy.

Measured 2026-12-22 on an Apple M2 Pro, comparing the page's selection with the scene's copy of it:

- Chrome 159: 15 of the 17 selections match pixel for pixel at DPR 1 and 2, on both entries. One differs by 1 px at DPR 1. The last runs across a button in the browser's own look, 1,001 px at DPR 1 and 4,092 px at DPR 2, all of it on that button.
- Firefox 151: at DPR 1 every selection of document text matches. In text fields the selected letters keep their own colour where Firefox draws them white, up to 2,664 px. At DPR 2 the edges of document text differ by up to 190 px more.
- Safari's engine, WebKit 26.5, at DPR 1: at most 36 px, all on edges, except where a selection crosses blocks: 578 px for two paragraphs, 33,335 px for a selection over the whole fixture.
- Dragging a selection across the fixture at DPR 2 in Chrome captured 9.0 times a second. It took 18 to 24% of the main thread, against 3 to 4% with no selection drawn, and none of 299 frames took over 25 ms. With the CPU slowed four times it captured 9.2 times a second at 31 to 33%, with 0 to 2 late frames.
- The drawing code loads with the first selection inside a source. In an app with the snapDOM adapter, the caret (#140) and the selection together add 12,371 B gzip on three.js, 2,077 of them loaded and 10,294 deferred. On `/gpu` they add 11,719 B, 1,865 loaded and 9,854 deferred. Both are measured against `26e64514`, the commit before the caret.

Two other ways were rejected. A CSS Custom Highlight over the same range paints only the font box, which left the note paragraph 199 to 1,496 px off at DPR 1 and 397 to 5,236 px off at DPR 2 (2026-12-05). snapDOM's own `captureSelection` option wraps the selected text in spans, which also paint the font box.

gate:handoff-fidelity compares the highlight on every step that selects text, and fails such a step when the page shows no selection before the lift. An `ElementSurface` copy is the one exception. On the highlight's pixels its lift may show the page without the selection, and its landing must show the page with it. gate:input-regions checks that a caret and a selection leave nothing behind in a source's store.

<a id="140"></a>

## #140 — A source that rasterizes a copy draws the caret on its store

snapDOM's copy of a focused field holds no caret. The source draws one on its store after each raster, in the field's `caret-color`, and keeps the pixels under it. A caret that moves or blinks puts those pixels back and draws at the new place, so it costs one texture upload and no capture. The paint count, the paint receipt and the frame generation stay as they were: a handoff's evidence does not move with a caret. `DomTextureSource.retouches` counts these changes for the uploaders. An HTML-in-canvas source has none, because Chrome paints its caret.

The scene shows a caret only where the page does. It shows none for a selected range, a transparent `caret-color`, a disabled field or a window without focus. A read-only field's caret does not blink, as in Chrome. The blink is 500 ms on and 500 ms off, Chrome's default. A page cannot read the user's own setting, so a system with another rate differs. Focus, input, a move of the caret and a `moveBefore` each start the blink again with the caret shown.

A field keeps its text where no page script can measure it, so the source lays the text out again. It does so inside a closed shadow root, and removes the text at the end of each read. The root's host stays on the page while any source has a caret or a selection, one for each document. Added and removed with each read instead, it changed the page at every blink, and snapDOM then read every style on the page again for its next capture. No observer on the document receives the text, and no page rule changes the measurement. For a password it lays out stand-in letters, which the browser masks into the same number of bullets.

While a typed letter waits for its capture, the caret stays beside the last letter the store pictures. Text a script sets is not captured by itself ([#64](capture-pacing.md#64)), so the caret stays beside the old text until a capture reads the new one. The next move of the caret asks for that capture. The next blink is timed only after a draw has shown the last one on a canvas inside the viewport. A Surface that is unmounted, off the screen, resting on the page or without a renderer therefore runs no timer.

Alternatives rejected: a new capture for each blink, at tens of milliseconds twice a second, and a caret node added to the captured copy, which needs that capture too. A caret mesh over the Surface would need a second draw in every material and pose, and it would not reach a material that samples the capture.

Measured 2026-12-22 in Chrome 159 on an Apple M2 Pro, on both bindings:

- The settled scene matched the page's caret, both shown and hidden, with 0 px different in a text field, a textarea and an editable element at DPR 1 and 2. It still did after a resize, a change of DPR and typing with `isolatedTextInputs`.
- Four seconds of blinking made no capture and ran one timer for each blink. With no text focused there was no timer.
- One blink on a 2,400 × 2,000 px store took 0.1 ms on the main thread. The GPU finished its frame in a median 6.0 ms on `/gpu` and 5.7 ms on three.js. A frame with no upload took 5.0 and 4.4 ms. `npm run probe:texture-uploads` repeats the count and the cost on three.js, in a smaller canvas.
- The first focus loads the caret's module. From a local server the caret appeared a median 21 ms after that focus on `/gpu` and 27 ms on three.js, and 4 and 9 ms after a later one. No frame took longer than 16.8 ms. A slower network adds its own time. Captures wait for the module until 100 ms after its load starts.

Measured the same day on three.js at DPR 1 and 2, in Playwright's headless Firefox 151 and WebKit 26.5. WebKit there is not Safari itself. The cases were a text field, a password field, a textarea and an editable element, before and after typing and arrow keys. The caret showed, blinked and moved in both.

- In WebKit it stood 0 to 1 px to the right of the page's own, on the same line. WebKit's caret is 2 px wide and the scene's is 1 px. From a text's second line on, WebKit's caret also starts 2 px higher.
- Firefox leaves its caret out of headless screenshots, so the scene's was compared with the caret position Firefox's layout reports. It stood less than 1 px to the left of that and 0.5 px below it.
- The caret position the source reads was within 1 px of each browser's in all 65 field styles tried, at both densities.

The scene differs from the page in four cases. Text under a perspective tilt on the page shows no caret. Neither does an `ElementSurface` or `useElementCapture` copy. Browsers withhold the caret's position in email and number fields, so those show one only while the field is empty, or in an email field typed from empty. A caret that other content on the page covers is still drawn.

<a id="141"></a>

## #141 — A relayed press selects the text a real press selects

A press the relay delivers places the caret, and a drag, a repeated press or Shift selects text, as the same press on the page does in that browser. Two presses take a word, three take a line or a paragraph, and a drag after them grows by whole words or paragraphs. Before this, a relayed press only moved focus (#139), so a person in the scene could not put the caret in a word or select one. On HTML-in-canvas's native route the browser does all of this itself, and nothing here runs.

`textPoint.ts` finds the character under the pointer from the layout: the nearest line of the text's client rectangles, then the nearest character on it. A text field's text is laid out again in the private root (#140), which is held for the whole press, so a drag neither adds it to the page nor removes it. No element of the app is written to. `textPlacement.ts` turns the point into a selection. A prevented `pointerdown` or `mousedown` selects nothing, as on the page in Chrome, Firefox and WebKit, by mouse and by emulated touch. Text under `user-select: none` is not selected either, and text under `user-select: all` is taken whole. A prevented `selectstart` stops a selection of document text. A text field sends the page no `selectstart` in any of the three browsers, so the relay sends none.

`pressText.ts` loads that code when a pointer first comes over content that takes relayed input. A press made before it arrives is kept and placed when it does, unless a key or another press has followed. A phone's first tap therefore places its caret.

Browsers differ, and the relay follows the one it runs in:

- On macOS, Chrome and Safari give a mouse selection no direction, and a shift-press moves its nearer end. Firefox and Chrome on Linux keep the end the selection started from, and so does any browser that reports a direction.
- On macOS a drag above the lines selects to the start of the text, and one below them to its end. Elsewhere the relay keeps to the pointer's column, which is unmeasured.
- A triple press takes the line break after the line, except in Firefox.
- A double tap takes a word only in text that can be edited.

Measured 2026-12-22 on an Apple M2 Pro, with each gesture made on the page and then in the scene:

- Chrome 159, 260 mouse gestures on snapDOM: 234 select the same on three.js and 233 on `/gpu`. Another 14 and 13 select the same text through other nodes. No click, drag, double press or triple press that stays on left-to-right text differs.
- Firefox 151: 86 of 95. WebKit 26.5: 90 of 95.
- A steady drag at DPR 1 takes 24 to 25% of the main thread, against 12 to 16% for the same drag selecting nothing. The rise is the captures of the changing selection, which #91 paces. At most 1 frame in 5 seconds took over 25 ms.
- The code adds 3.8 to 4.7 KB gzip to the deferred size of an app that shows a Surface. It adds up to 307 B to the loaded size on three.js, and nothing on `/gpu`.

These limits hold:

- A drag that ends off the text can select more or less than on the page. That is 6 of Chrome's 260 gestures, and most of the differences in Firefox and WebKit. One that ends in a text field or on unselectable text differs too, 2 more.
- A shift-press in a Surface that does not hold the selection starts a new one. The page extends the old one, across everything between.
- A field that scrolls does not scroll during a drag.
- On `/gpu` a drag stops following the pointer past the Surface's edge, because that binding does not capture the pointer (#132).
- A drag in right-to-left text ends at another character than on the page.
- A right press does not select the word under it, and a double press on a disabled field selects nothing.
- In Firefox a double press on a space selects the space. The page selects the word before it.
- A number or email field takes focus and no caret position, because browsers withhold it.
- Windows and physical touch and pen hardware are unmeasured. On Linux only Chrome is measured, by the `press-text` case in CI.

Alternatives rejected: `document.caretPositionFromPoint` answers for what is on top at that point, which is the canvas. Reaching the content meant writing `pointer-events` on the app's elements during each press, and it matched 64 of 69 gestures in WebKit where the layout matched 68. Loading the code with every Surface would charge pages whose Surfaces are never touched.

The conformance cases in `tests/conformance/pointer/forwardPressText.test.ts` check the late load, the prevented events and the second pointer. The `press-text` case of `probe:api-regressions` makes 13 gestures on 6 kinds of text, on the page and then in the scene, on both engines, and requires the same selection. It fails on any change a drag makes to the page outside Munari's own hosts and snapDOM's. It fails under two source faults: `press-places-nothing`, and `drag-changes-page`, which stops holding the private root.

<a id="142"></a>

## #142 — A relayed press carries the count of the real press

A press the relay delivers sends its click count, `detail`, on `mousedown`, `mouseup` and `click`. The second press in a row sends a `dblclick` after its `click`. Before this the count was always 0 and no `dblclick` was sent, so a double-click handler on Surface content never ran in the scene.

What the page does, measured with a mouse and emulated touch on an M2 in headless Chrome 159, 22 Dec 2026:

- The count goes up with each press in a row. Only a count of 2 sends a `dblclick`.
- The count does not depend on the element. A second press on another element sends the `dblclick` there. When the press and the release are on different elements, their common ancestor gets the `click` and the `dblclick`.
- A handler that prevents `pointerdown`, `mousedown` or `click` changes no count and stops no `dblclick`.
- Each mouse button starts a count of its own. Only the primary button sends a `dblclick`.
- A tap continues the count within 400 ms of the last release and 20 px of the last tap. A finger that slides 18 px ends the count, even if it comes back, and one that slides 12 px does not. A long press counts as a tap. The count starts again after three taps.
- A disabled control hears none of these events (#138), but a press on it is counted.

`trackPointerPlace` reports each real press to `pressCount.ts`, the only count. It listens at `window` capture, because each binding's pointer gate stops the presses it claims at `document` capture. The relay's events and the word or paragraph a press selects (#141) both read it. Presses on the page count too, so a Surface that lifts between two presses still hears the double click. After a landing the browser counts for itself. The relay cannot read the browser's count, because `/gpu` gets no real `mousedown` (#132).

These limits hold:

- Mouse presses repeat within 500 ms and less than 5 px. Chrome on Linux allows 2 px and counts to three. macOS and Windows use the person's own setting, which a page cannot read.
- A press made by calling `forwardPointer` counts as 1 when no real pointer is behind it, or when no Surface or `trackPointerPlace()` is tracking the pointer.
- The relay sends the `click` and the `dblclick` in one step. React state that the `click` handler sets may not have rendered when the `dblclick` handler runs. The page's order there is unmeasured.
- The renderer canvas still gets its own `dblclick`, which a mesh's `onDoubleClick` needs. A listener on the document hears both. `isRelayed` tells them apart.
- A label's `click` carries the count, and the `click` the browser then sends to its control has `detail` 0. On the page that one carries the count too.
- A tap that stops a flick's momentum presses the content in the scene. On the page Chrome drops that tap on Linux, and its source does the same on Windows and Android.
- The relay sends no `auxclick` and no `contextmenu`.
- Firefox, Safari and physical touch and pen hardware are unmeasured.

The conformance cases in `tests/conformance/pointer/forwardPressCount.test.ts` check the rule. The `press-count` and `press-count-gpu` cases of `probe:api-regressions` send 19 mouse and touch sequences to the page and again to the scene, on both engines, and require the same events. The Surface mounts after its canvas there, so the canvas's pointer gate listens first. The cases also land and lift the Surface between two presses. They fail under two source faults: `no-dblclick`, and `count-stays-one`.
