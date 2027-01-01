# Changelog: 0.9.x

Newer releases are in [CHANGELOG.md](../CHANGELOG.md).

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
