# live-bake-stall

`npm run probe:live-bake-stall` measures what a scene's live environment bake
costs the page while a person moves the pointer over it. It is a measurement
with no speed threshold unless `MAX_UPLOAD_MS` or `MAX_FRAME_MS` is set.

Marble Hand and Knobs bake their reflections live from a room each paints on
the CPU. Each room used to be a GPU-backed 2D canvas, which Chrome uploads by
reading it back behind every queued GPU frame ([decision #74](../../docs/decisions/capture.md#74)).
On SwiftShader that read held the main thread for over a second per bake.

For each scene in `SCENES`, each page load waits for the first bake, then
moves the mouse in a circle 20 times a second for `WAKE_MS`. Real pointer
input keeps the lab's rest clock awake, so the scene keeps baking. Over that
window it records:

- the page's animation frame intervals, and frames over 100 ms;
- Chrome's long animation frames, with their blocking time;
- how long each event of 16 ms or more that Event Timing reports waited
  before its handlers ran;
- the main-thread time of every `copyExternalImageToTexture`, by source kind,
  size and canvas storage (`willReadFrequently`), and of every `writeTexture`,
  by size; also each one's total per second;
- the main-thread time per second of the 2D calls that paint or read pixels
  (`clearRect`, `fillRect`, `fill`, `stroke`, `drawImage`, `getImageData`,
  `putImageData`), by canvas;
- the bakes the scene made, from the environment texture's
  `userData.generation`.

It prints the median, p95 (nearest rank) and maximum of each. It fails when
the setup did not hold: no frames, no bake in the window, or a scene that did
not draw on WebGPU.

## Environment

- `SCENES` (`marble-hand,knobs`): lab scenes to open with `?scene=<id>&framed`.
- `RUNS` (1): page loads per scene.
- `WAKE_MS` (6000) and `SETTLE_MS` (3000): the measured window, and the wait
  after the first bake before it.
- `MAX_UPLOAD_MS`, `MAX_FRAME_MS`: optional limits on the longest canvas
  upload and the longest frame interval.
- `LIVE_BAKE_STALL_OUTPUT`: where `summary.json` goes.
- `CHROME_HEADLESS_SHELL` runs that binary as the headless shell; otherwise
  `findChrome` picks Chrome.

On Linux, `webgpuChrome.mjs` renders through SwiftShader, so the default run
there measures the software adapter.

## Limits

Headless Chrome and the Vite development build. A headless page on a real GPU
draws at most 60 frames a second, so GPU time that fits inside a frame is not
seen. Event Timing does not report pointer moves, so the input delays cover
only the boundary events the moves cause, such as `pointerover`; the probe
sends no clicks. Canvas storage is the `willReadFrequently` the page asked
for, not the backing Chrome chose. A GPU-backed canvas defers its
rasterization, so its 2D calls time only the recording, and the flush lands
in its upload. Compare runs of the same Chrome binary only.
