# Changelog: 0.10.x

Newer releases are in [CHANGELOG.md](../CHANGELOG.md).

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
