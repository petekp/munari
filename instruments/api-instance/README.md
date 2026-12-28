# API instance checks

- `npm run probe:api-instance` serves the fixture and prints its URL. `/surface.html` uses the public Surface API.
- `npm run probe:api-instance-check` makes real clicks and checks four-corner alignment, state, resize and scroll across six canvas and camera cases. `LAYOUT_MOVE=1` adds a sibling-only move with no draw.
- `npm run probe:api-lifecycle` checks a late host, host removal and remount, renderer startup failure, and unavailable HTML capture. It also crashes Chrome’s GPU process mid-lift with HTML-in-canvas and snapDOM. The first loss must return the form to the page before a new renderer lifts it again. A second loss during that lift must leave the form on the page. Through both losses and in the startup failure case, the original input must keep its value, backward selection and focus. Typing must replace the selection without refocusing the input.

## Native form controls

Run `npm run probe:api-lifecycle -- --controls` with hardware WebGPU. The dark text field uses its native background, then black and white backgrounds. Each runs with the browser’s selection color and an explicit field highlight. The native background also runs with a highlight inherited from the document root.

The probe compares the whole form at 1× and 2× on both capture engines. It checks a repeated page image, the canvas used for the WebGPU upload, the settled scene and the return to the page. It reports changed pixels inside the radios, inside the field, within four CSS pixels around it and elsewhere. Every difference fails. Use `--pixels` separately to check the intervening frames during renderer loss.

The probe also compares unfocused hover and focused empty search fields in light and dark mode. A transparent caret keeps the blink out of the empty-field comparison. The focus outline remains visible.

The selected search case uses a React-declared `type="search"`. It locates Chrome’s clear button by hiding it for a reference image after the return. On the page and after a second lift, the probe moves to the button once, then presses and releases without another move. Both clicks must clear the same focused input and produce trusted `pointerdown`, `input` and `search` events.

Before those comparisons, the same command presses a filled search field on three.js and on `/gpu` (`searchPress.mjs`). The mouse goes to the clear button in one move and rests until the live field stands hovered under it. A quick press, and a press held for several frames while the mouse moves, must each clear the field. A press on the button beside the field must reach that button once. Two presses on a number field's up arrow, with no mouse move between them, must each add one. On `/gpu` every case also runs with `pointerRoute="relay"`.

## Visual continuity during GPU loss

Run `npm run probe:api-lifecycle -- --lift-only` to record just the selected form’s lift and return. It checks both engines at 1× and 2× without triggering a loss. Each numbered image includes the field state sampled at the start of that page frame. A visible change still fails even when the original field keeps focus and its selection.

Add `--mixed-scale` to `--lift-only` to draw a 2× canvas on a 1× display and a 1× canvas on a 2× display. The latter uses an experimental second SurfaceCanvas over the form. It owns a separate renderer and depth buffer. The page and the scene share one form. The primary canvas keeps its requested size. The probe compares the entire form and a two CSS pixel margin on every frame.

Add `--interrupt` to either lift check to reverse the lift, reverse the return and land back in the scene before releasing it. The moving form stays flat. Each recorded frame must retain the original field, focus, value and backward selection.

Run `npm run probe:api-lifecycle -- --pixels` on a Mac with hardware WebGPU. It records both crashes at 1× and 2× with each capture engine. Add `--device-loss` to keep Chrome’s compositor alive while destroying the renderer’s WebGPU devices. Three ignores intentional disposal, so this control changes the reported reason for those devices to `unknown`.

The probe compares the focused input before and after selecting “this” to identify the pixels in its highlight. It records a normal lift and return with that selection before triggering either loss. The live input must keep its value, focus and backward selection throughout.

The form moves one CSS pixel per page frame. A stripe in the form changes color after each loss. The probe checks the stripe, compares the rest of the form with its focused page image, and checks for leftover pixels along its path. Any difference fails. The detector also replays a missing highlight, a one-level change to one selected pixel, a blank image, a previous position and old content at the current position. Each fault must be detected.

The frame counter uses DOM elements because the crash can clear a canvas counter. A missing page frame fails coverage even if the images on either side match. Chrome’s screencast cannot establish what a physical display showed between recorded images.

`API_PROOF_OUTPUT` sets the folder for `results.json`. Each recording includes its scale, engine, input checkpoints, frame measurements, coverage gaps and fault checks. The normal lift time spans the page frame of the request to the first frame starting in the scene. The main-thread average includes recording overhead during the round trip.

### Comparing screencast gaps with the display

Run `npm run probe:api-lifecycle -- --pixels --display` in an unlocked macOS session with the command line developer tools and Screen Recording permission. Keep the test window unobstructed on the main display. Run once at each native backing scale you need. Use a separate `API_PROOF_OUTPUT` folder per run. Add `--device-loss` for the control.

Chrome records a screencast and compositor trace. ScreenCaptureKit independently records the test window’s viewport on the display. Each recorder compares the form with its own stationary reference because WindowServer can convert colors. Both checks require exact pixels and complete coverage. A display image never fills a hole in Chrome’s recording.

In `results.json`, open `recovery.pixels.display.trace`. Each entry in `frames` joins the images by the page counter. Chrome’s main frame flow links the counter to the compositor source, sequence and reported states. A sequence number can recur after a crash. The `gaps` list brackets each missing run with display image indices and lists Chrome presentation feedback within that time interval. The feedback can include browser UI.

When the counter disappears, `unreadable` records the image index and time. A non-null `solidRGBA` means one color covered every possible position of the form. `blankImages` identifies those images within each gap. They have no recoverable frame number.

The engine directory holds numbered display PNGs, `samples.json` and `trace.json`. Display sample times are monotonic milliseconds. Trace times are microseconds. An unreadable counter, missing frame, interrupted stream or incomplete trace fails the diagnostic. Neither a trace event nor consecutive display samples prove what reached a physical panel between samples.
