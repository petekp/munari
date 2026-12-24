# gpu-hit-frame

Probe: whether a press on a moving `/gpu` Surface hits the mesh of the frame
on screen. `npm run probe:gpu-hit-frame`.

A draw moves a Surface's mesh before the browser shows that draw. Until the
next animation frame, the pointer gate hits the mesh of the frame before it
(`packages/react/src/gpu/previousMesh.ts`, decisions.md #33).

The probe opens gpu-studio's fisheye tab with each capture engine at DPR 1 and 2.
On each trial it sends the pinned lens between rows 4 and 23. A random count of
frames into the spring's travel, it moves a real mouse to a random height in
the queue, waits a random 0 to 34 ms, presses, and releases 30 to 90 ms later.
The page records the lens each frame drew and when that frame's turn on screen
came, which is the next animation frame. At each trusted `pointerdown` and
`pointerup`, before the gate's listeners run, it records the row under the
pointer for the latest lens and for the lens one frame behind
(`__gpuStudio.fisheyeRowAt`). The relayed event's target names the row the
raycast hit.

Only a telling press can fail the rule: one made before the latest frame's turn
on screen, at a point where the two lenses show different rows. The probe fails
when fewer than 80 % of telling presses, or 95 % of all moving presses, hit the
row on screen. It also fails on fewer than 8 telling presses, on the wrong
capture engine, and on a page error. A press at a row's edge can miss by one
row, because the page and the raycast round differently there.

On 2026-12-23 (m2, headless Chrome 159), 104 of 105 telling presses and releases hit
the row on screen. With the raycast put back on the latest mesh, 1 of 109 did,
and all four conditions failed.

`TRIALS` (default 80) sets the presses per condition, and `THROTTLES` (default
`1`) the CPU throttle rates. `HIT_FRAME_OUT` is a path for every trial as JSON.
`HIT_FRAME_IN` judges such a file without a browser.

What it leaves out: the page cannot see when the compositor shows a frame, so
"on screen" follows the animation frame clock. Headless Chrome has no display,
and its frames follow its own begin-frame clock rather than a panel's refresh.
It presses one scene, with a mouse, and does not check the Done button or hover.
