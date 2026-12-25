# /gpu scroll sync

`STRICT_CAPABILITY=1 npm run gate:gpu-scroll-sync` scrolls a long `/gpu` page. It fails when Surfaces trail the page, when a frame shows bare page HTML, or when Surfaces are freed and rebuilt on a reversed scroll ([#86](../../docs/decisions/canvas-frames.md#86)). It also fails when a scroll of plain Surfaces draws more than 2 frames ([#127](../../docs/decisions/canvas-frames.md#127)).

The control is a `position: fixed` canvas, which must show the lag on every run.

A recording must hold every page frame, and is made again up to 3 times. On Linux it uses BeginFrame in chrome-headless-shell, so set `CHROME_HEADLESS_SHELL` to its path. On macOS it uses the screencast, because Chrome refuses BeginFrame there. BeginFrame needs three frames per wheel step: with one, the fixed canvas measured no lag.

A held Surface must keep the box that IntersectionObserver sees. Hiding it with `clip-path: inset(50%)` rebuilt a Surface on reversal in 3 of 3 runs (m2, Chrome 159, 2026-12-13).

It does not test other row sizes, faster scrolling, other browsers, or a browser without IntersectionObserver `scrollMargin`.
