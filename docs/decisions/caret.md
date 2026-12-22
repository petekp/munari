# Decisions: the text caret in a scene

How a scene shows the caret of a focused field when the capture engine draws none. What a handoff keeps identical is in [fidelity.md](fidelity.md). Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="140"></a>

## #140 — A source that rasterizes a copy draws the caret on its store

snapDOM's copy of a focused field holds no caret. The source draws one on its store after each raster, in the field's `caret-color`, and keeps the pixels under it. A caret that moves or blinks puts those pixels back and draws at the new place, so it costs one texture upload and no capture. The paint count, the paint receipt and the frame generation stay as they were: a handoff's evidence does not move with a caret. `DomTextureSource.retouches` counts these changes for the uploaders. An HTML-in-canvas source has none, because Chrome paints its caret.

The scene shows a caret only where the page does. It shows none for a selected range, a transparent `caret-color`, a disabled field or a window without focus. A read-only field's caret does not blink, as in Chrome. The blink is 500 ms on and 500 ms off, Chrome's default. A page cannot read the user's own setting, so a system with another rate differs. Focus, input, a move of the caret and a `moveBefore` each start the blink again with the caret shown.

A field keeps its text where no page script can measure it, so the source lays the text out again. It does so inside a closed shadow root, on a host that is added and removed within one read. No observer on the document receives the text, and no page rule changes the measurement. For a password it lays out stand-in letters, which the browser masks into the same number of bullets.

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
