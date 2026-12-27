# /gpu scroll sync

`STRICT_CAPABILITY=1 npm run gate:gpu-scroll-sync` scrolls a long `/gpu` page. It fails when Surfaces trail the page, when a frame shows bare page HTML, or when Surfaces are freed and rebuilt on a reversed scroll ([#86](../../docs/decisions/canvas-frames.md#86)). It also fails when a scroll of plain Surfaces draws more than 2 frames ([#127](../../docs/decisions/canvas-frames.md#127)).

Cards held 60 px above the page must slide against it by at most 1.5 px in each 10 px step of a 640 px scroll ([#151](../../docs/decisions/canvas-frames.md#151)). A step that draws no frame fails the run in its own words. `npm run gate:fault -- gpu-scroll-sync camera-over-canvas` stands the camera over the canvas again, and the cards must then jump.

The control of the lag check is a `position: fixed` canvas, which must show the lag on every run.

A recording must hold every page frame, and is made again up to 3 times. While the page scrolls, each page frame waits until the recorder has the picture of the one before, and Chrome keeps scrolling meanwhile. So the page is as slow as its recording, which is when a canvas falls behind. Without the wait, the Linux runner missed a page frame in 10 of 45 recordings. BeginFrame control records every frame but cannot show this lag ([beginFrames.mjs](../beginFrames.mjs)).

A held Surface must keep the box that IntersectionObserver sees. Hiding it with `clip-path: inset(50%)` rebuilt a Surface on reversal in 3 of 3 runs (m2, Chrome 159, 2026-12-13).

It does not test other row sizes, faster scrolling, other browsers, or a browser without IntersectionObserver `scrollMargin`.
