# /gpu scroll sync

`STRICT_CAPABILITY=1 npm run gate:gpu-scroll-sync` scrolls a long `/gpu` page. It fails when Surfaces trail the page, when a frame shows bare page HTML, or when Surfaces are freed and rebuilt on a reversed scroll ([#86](../../docs/decisions/canvas-frames.md#86)). It also fails when a scroll of plain Surfaces draws more than 2 frames ([#127](../../docs/decisions/canvas-frames.md#127)).

Cards held 60 px above the page must slide against it by at most 1.5 px in each 10 px step of a 640 px scroll ([#151](../../docs/decisions/canvas-frames.md#151)). A step that draws no frame fails the run in its own words. `npm run gate:fault -- gpu-scroll-sync camera-over-canvas` stands the camera over the canvas again, and the cards must then jump.

The control of the lag check is a `position: fixed` canvas, which must show the lag on every run.

A recording must hold every page frame, and is made again up to 3 times. While the page scrolls, each page frame waits until the recorder has the picture of the one before, and Chrome keeps scrolling meanwhile. So the page is as slow as its recording, which is when a canvas falls behind. Without the wait, the Linux runner missed a page frame in 10 of 45 recordings. BeginFrame control records every frame but cannot show this lag ([beginFrames.mjs](../beginFrames.mjs)).

A held Surface must keep the box that IntersectionObserver sees. Hiding it with `clip-path: inset(50%)` rebuilt a Surface on reversal in 3 of 3 runs (m2, Chrome 159, 2026-12-13).

`scrollDraws.mjs` counts the frames that 8 small scrolls draw at rest, on `/gpu` and on three.js ([#153](../../docs/decisions/canvas-frames.md#153)). Each case then runs again with one part of the rule taken out, and the run fails unless its own check notices.

| Scroll | Must draw | The part taken out |
| --- | --- | --- |
| A box over the canvas | each step, once, and app code sees the new offset | the box counts as not over the canvas; on `/gpu`, also one draw per event |
| A box over a canvas longer than the window (`/gpu`) | each step | the box counts as not over the canvas |
| A box beside the canvas | nothing | any box counts |
| A box over a canvas with no Surface | nothing | the canvas draws without Surfaces |
| A box over the canvas, with no app code | nothing | the scene always counts as showing its place |
| The page, with app code in the scene | each step | app code does not count |
| The page, with the canvas outside the window | nothing | the canvas draws out of view |
| The page, with no app code | nothing, and the live card stays on its mesh | the scene always counts as showing its place; on three.js, also the live card stays behind |
| The page, with a lit finish and no app code (three.js) | each step | the light's place does not count |
| A box in a closed drawer, which then opens | nothing, then the missed frame | on three.js, the missed change is forgotten |

A box step sends four scroll events more than the browser does. The three.js fixture turns off R3F's own scroll listener, which draws once after a window scroll ends.

It does not test other row sizes, faster scrolling, other browsers, or a browser without IntersectionObserver `scrollMargin`.
