# gpu-video-first-frame

`STRICT_CAPABILITY=1 node instruments/gpu-video-first-frame/run.mjs` measures, in
hardware Chrome, how long after a video can first be drawn its picture reaches the
canvas of `@petepetrash/munari/gpu`'s `video-copy` and `external-texture` slots
(decisions.md #85). Run `npm run build` first: the probe builds one page with Vite
against `packages/react/dist` (or `AFTER_DIST`), serves it locally, and loads it in
a fresh page `ROUNDS` times (default 15) per slot.

Each load reports, from navigation start, `loadeddata` on the video, the first
`render()` and the first render after which the card's pixels vary (a transparent
fallback and the flat card behind it do not). The gap between `loadeddata` and that
render is what a slot that loads late would lengthen. With `BEFORE_DIST` set to
another built package, the builds alternate load by load and the report adds the
paired difference of the gap with a seeded percentile-bootstrap 95% interval.

A third copy of the page runs with the server holding back the video draw chunk by
`DELAY_MS` (default 100). The run fails unless that lengthens the gap by at least half
the delay, which shows the probe sees a late chunk.

Limits: a local server, so the chunk arrives in about a millisecond; one 600×396 H.264
clip; headless Chrome at 60 Hz, so times move in 16.7 ms steps; one machine. Local
only; CI membership is unchanged.
