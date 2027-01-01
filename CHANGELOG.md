# Changelog

## Unreleased

### Fixed

- With snapDOM in Safari, a page used more memory with every capture and never
  gave it back. Munari now loads its captures in an empty, hidden `<iframe>`
  that it replaces from time to time. You will see it in DevTools beside
  `<body>` while a Surface is mounted. It takes no space or focus. Content with
  a `<canvas>` that keeps changing still adds to Safari's memory.

## 0.10.0 — 2026-12-25

**A press on a `<select>` in the scene opens the browser's own picker, and a press
on overlapping cards reaches the front one.** If you use `/advanced`, read the
notes on `trackFocusModality` and `nudgeSelect` below.

### Fixed

- Content styled by `id`, or by a control's `name`, looks the same in the scene
  and through a lift and a landing as on the page. Rules such as `#card button`
  and `input[name="city"]` used to miss the scene's copy. While such content is
  mounted, Munari adds selectors to those rules in memory, so DevTools shows them
  longer. A stylesheet from another origin needs CORS headers, and development
  warns when one has none.
- On `/gpu`, switching tabs during a press on content with
  `pointerRoute="relay"` left the content pressed, and the next click on the page
  beneath the canvas was lost. The content now gets a `pointercancel`, as on
  three.js. It gets one too when the canvas unmounts during the press.
- On `/gpu`, a press or hover on a Surface that is bending now reaches what is on
  screen. So does one on any moving Surface with `pointerRoute="relay"` or with
  snapDOM. It used to reach the next frame's position, so a press on a bending
  list could land one row off.
- On both bindings, content with `pointerRoute="auto"` kept `data-active` after
  a tab switch during a press. It now clears.
- On `/gpu`, a page with several moving Surfaces does less main-thread work. Each
  Surface with `pointerRoute="auto"` used to make Chrome recalculate style again
  in every frame. While they move, they now share one recalculation.
- On `/gpu`, a Surface inside another moving Surface took its pointer input one
  frame late, where it stood in the frame before. It now takes it where it is
  drawn.
- On `/gpu`, a click on the front of two overlapping cards could go to the card
  behind it. This needed a wrapper with its own stacking context, such as one
  with a `transform`, around the covered card. The front card now gets the hover,
  the click and the focus.
- On three.js, a click on the front of two overlapping cards could go to the card
  behind it, along with the hover and the focus. This happened when the covered
  card came later in the DOM. The nearer card now gets them. One that lets the
  pointer through, for example with `pointerEvents="none"`, still does.
- On three.js, content could stay blurry after it moved or changed size, or after
  its window moved from a 1x to a 2x screen. It stayed blurry until something else
  made the canvas draw.
- On three.js in Chrome on a 3x screen, content in the scene could be squeezed by
  one row of pixels, which blurred it.
- A press on a `<select>` in the scene could change its value to the next option,
  with no picker shown. It happened wherever Munari relays the press, as on a
  bent card, with snapDOM and on a tap where two cards overlap. The press now
  opens the browser's own picker over the select, and only the user's choice
  changes the value. In Safari this works with a mouse. A tap there focuses the
  select and leaves its value alone.
- A focused `<select>` in the scene now opens its picker from the keyboard over
  the select, in Chrome and in Safari's engine. The picker used to open in the
  wrong place, or with snapDOM not at all. If you call `trackFocusModality` from
  `/advanced`, pass it a function that says where you draw an element's centre.
- A click on the page did nothing when it came after a right press or a Ctrl+click
  on content in the scene had opened the browser's context menu. This happened in
  Safari on three.js and in Chrome on `/gpu`. The click now works, and the content
  gets a `pointercancel` once the menu has closed. If your page prevents
  `contextmenu`, a right-button drag still gets every move and its release. In
  Safari on three.js, a right press during a left or middle drag still loses the
  next click on the page.
- A `Dial` kept turning with no button held after a right press or a Ctrl+click on
  it opened the context menu. It now stops and settles in the nearest
  detent. It also stops when the window loses focus or the page is hidden during a
  drag.
- Only the main mouse button turns a `Dial`, as on a range input. A middle or right
  drag that starts on it now reaches your camera controls.
- A canvas that follows a clock from `createRestClock` kept drawing every frame
  after the context menu opened, and in Safari after a `<select>` closed its list. It
  drew until the next press ended. It now rests.
- In Safari on a Mac, the first press on the scene after a `<select>` on the page
  closed its list did nothing. It now works.
- On three.js, the scene could be stretched by up to one row or column of pixels,
  which blurred its text slightly. This happened at most canvas sizes on an iPhone
  with a 3x screen, with `quality="medium"` on a 2x screen, and in Chrome on pages
  zoomed to 110%. At 125% display scaling it was one size in five. The canvas now
  fits its pixels. In Chrome a few sizes are still stretched on a zoomed page.
- A component that calls `useCaptureFrame` no longer renders again each time the
  copy falls behind its element or catches up. It renders again only when the
  capture becomes ready, stops being ready or fails.
- `copyBehind` is now right in three cases where it was wrong. An
  `ElementSurface` that left the scene as a new copy finished kept reporting it
  after coming back, with the current copy on screen. An `ElementSurface` on the
  page no longer reports it. `useElementCapture` now reports it when the element
  changes again during the first copy after a failed one.

### Removed

- `nudgeSelect()` is gone from `/advanced`. It stepped a `<select>` to its next
  option, and nothing needs it now.

## 0.9.0 — 2026-12-23

**A press on text in the scene places the caret, and dragging or double-clicking
selects text, as on the page.** If you use snapDOM, update `@zumer/snapdom` to
3.11.1 or later with this release.

### Added

- With snapDOM, selected text shows its highlight in the scene and while a
  Surface lifts and lands. During a drag the highlight updates at most nine
  times a second. A control the browser styles itself, such as a plain text
  field with no CSS, shows no highlight.
- A press on text in the scene places the caret where it lands. Dragging,
  pressing two or three times and holding Shift select text as they do on the
  page. The code loads when a pointer first comes over a Surface.
- A double-click on content in the scene sends `dblclick`. `mousedown`, `mouseup`
  and `click` carry the press count in `detail`, as on the page.
- On `/advanced`, an `ElementRasterizer` can draw the selection. Give the
  function a `loadSelection()` method that loads its drawing code. Every
  rasterizer now receives a fourth argument, `RasterizeOptions`. Its `selection`
  holds the boxes and the text to draw, and is `null` without `loadSelection()`.
  `ElementSelection`, `SelectedBlock`, `SelectionBox` and `RecoloredText` are
  its types.
- `/advanced` exports `withFieldText()`. It lays a text field's value out in a
  hidden element and passes that `FieldText` to a callback, which can measure
  it. The browser gives no way to measure text inside the field itself.
  `withPrivateElement()` lays out any element the same way, where no script,
  style rule or observer of the page reaches it.
- `createVisualCopy()` returns a copy with `installIn(parent)`. It updates the
  copy `parent` already shows, so use it for a copy you refresh. Import
  `@petepetrash/munari/style.css` with it, which stops the updated copy from
  running transitions. Keep `attached()` for a copy that other code inserts.

### Changed

- snapDOM capture needs `@zumer/snapdom` 3.11.1 or a later 3.x release.
  Update it together with Munari.
- Dragging a Surface by its text now also selects that text, as the page does.
  To drag without selecting, set `user-select: none` and
  `-webkit-user-select: none` on the content, or call `preventDefault()` on its
  `mousedown`.
- A press in the scene now clears or replaces the text selected on the page, and
  a press on text sends the content a `selectstart` that it can cancel.
- A click relayed from the scene has a `detail` of 1 or more, where it was 0.
  Code that reads 0 as a keyboard click no longer counts these as keyboard
  clicks.
- A `dblclick` listener on the document hears a double-click in the scene twice:
  from the content, and from the canvas as before. `isRelayed()` on
  `/advanced` picks out the one from the content.

### Fixed

- snapDOM 3.11.1, which a new install already gets, broke two things in 0.8.1.
  A field's absolutely positioned `::before` or `::after` drew twice, so a
  translucent one looked darker. With `isolatedTextInputs`, a Surface that also
  held a scrolled textarea with a placeholder stopped updating after the first
  letter typed, and reported `a clipped placeholder needs a unique id or
  data-munari-anchor`.
- With snapDOM 3.11.1, a capture no longer holds the text of a field or
  element that `-webkit-text-security` masks. With 3.11.0 and earlier, the
  captured picture or the SVG behind it held that text.
- On `/gpu`, a Surface that lifted with text selected in a field put that field's
  value, a password included, into a hidden element of the page for a moment.
  Other scripts on the page could read it there. Munari now measures the text in
  a closed shadow root.
- With snapDOM, a scrolled textarea or text field shows its scrolled text in the
  scene, and a field's statically positioned `::before` or `::after` draws.
- A tap that only stops a scroll no longer clicks content in the scene when the
  browser gives that tap no click on the page. A lift or landing asked for
  during such a tap waits for it, for at most half a second.
- On Three.js, a tap right after a slide could be lost on a busy page.
- On an iPhone or iPad, a tap on content in a `Surface` on the page, or in an
  element captured with `useElementCapture`, clicks. Before, it could do
  nothing, because Munari replaced its hidden copy of the content during the
  tap. Munari now updates that copy in place.

Releases 0.8.0 and 0.8.1 are in [docs/changelog-0.8.md](https://github.com/petekp/munari/blob/main/docs/changelog-0.8.md), releases 0.7.0 and 0.7.1 are in [docs/changelog-0.7.md](https://github.com/petekp/munari/blob/main/docs/changelog-0.7.md), releases 0.6.0 to 0.6.2 are in [docs/changelog-0.6.md](https://github.com/petekp/munari/blob/main/docs/changelog-0.6.md), release 0.5.0 is in [docs/changelog-0.5.md](https://github.com/petekp/munari/blob/main/docs/changelog-0.5.md), and releases 0.4.1 and earlier are in [docs/changelog-0.4-and-earlier.md](https://github.com/petekp/munari/blob/main/docs/changelog-0.4-and-earlier.md).
