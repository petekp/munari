# idle-render

Local probe, not a CI gate. It measures what a `SurfaceCanvas` page costs while
nobody uses it, and finds lab scenes that stop updating when their canvas
draws on demand. Decisions #87 and #88 cite its cost numbers. `run.mjs` is
the entry point; each mode lives in its own module beside it.

```bash
OUT=.scratch/out/cost MODE=cost ROUNDS=3 npm run probe:idle-render
OUT=.scratch/out/cost MODE=cost PAGES=knobs MODES=authored,default-always npm run probe:idle-render
OUT=.scratch/out/activity MODE=activity npm run probe:idle-render
OUT=.scratch/out/fixture MODE=fixture npm run probe:idle-render
OUT=.scratch/out/grid MODE=grid ROUNDS=3 npm run probe:idle-render
OUT=.scratch/out/frame MODE=frame ROUNDS=3 npm run probe:idle-render
OUT=.scratch/out/logo MODE=logo ROUNDS=4 npm run probe:idle-render
OUT=.scratch/out/shell MODE=shell ROUNDS=5 npm run probe:idle-render
```

- A Vite transform patches `SurfaceCanvas.tsx` in the served copy only. It
  chooses each canvas's frame loop from `__idleRenderMode`:
  - `authored` keeps what each scene passes, and `"demand"` where it passes
    nothing, as shipped;
  - `default-always` gives `"always"` to canvases that pass nothing, the
    default before #87;
  - `all-demand` and `all-always` override every canvas.

  It also turns on three's timestamp queries for every `SurfaceCanvas`
  renderer and for the Light scene's own renderers. The run fails if the
  transform matched nothing, and a page fails on an unknown mode.
- `cost` measures a 5 s quiet window after an 8 s settle: frames per
  canvas (`getCurrentTexture` calls), GPU time (sum of pass durations), main
  thread time, and CPU time per Chrome process. `PAGES`, `MODES` and
  `ROUNDS` narrow it. Passes can overlap on Apple GPUs, so GPU time is an
  upper bound on busy time. A scene following a rest clock (#88) rests 6 s
  after its last input, so the 8 s settle puts the window at rest.
  `PAGES=lab` measures every lab scene. `RAF_SITES=1` counts
  animation-frame callbacks by the module that asked for each.
  `WAKE=1` then moves the mouse across the page for 1 s and
  reports the frames drawn, which must be above 0 for a scene whose ambient
  motion rests.
- `activity` runs each lab scene with `?bare` in four modes, sweeps the
  pointer and clicks the centre, and compares the settled screenshots with
  `all-always`. A second `all-always` run gives the noise floor. It does not
  drag, type, scroll or focus, and pixel differences mean nothing on scenes
  that animate continuously.
- `fixture` mounts 12 Surfaces and an author's `useFrame` animation
  (`fixture/`) with `frameloop` unset and `"always"`. It records idle
  frames, the frames an external `invalidate()` draws, a resize, and a
  renderer loss forced with CDP `Browser.crashGpuProcess`.
- `grid` mounts 12 Surfaces (`grid/`) on either entry, in the scene and on
  the page, under an ancestor translated by 0 and by 0.25 CSS px. Each
  configuration loads with and without the page slot's device-grid hook
  (a served patch), alternating order by round, and records animation-frame
  callbacks, frames, main-thread task time and renderer CPU time over the
  quiet window, the time of the first render's synchronous commit, and the
  time from that commit to the second animation frame after it. It does not measure a display's compositor or GPU time.
- `frame` mounts the `grid/` fixture's twelve /gpu Surfaces in the scene with
  no shadow, a cast shadow that fades the card's CSS shadow, or the silhouette
  shadow of a bent card. Each loads at rest, drawing every frame with nothing
  moving (the /gpu canvas's `frameloop="always"`), and with the pointer
  moving over the cards. It
  records animation-frame callbacks, frames, main-thread task and script time
  per second, script time per drawn frame, renderer CPU time and GPU-process
  CPU time, then profiles
  a separate window (`PROFILE_MS`, 0 skips it). `STATES` and `SHADOWS`
  narrow it. It does not measure GPU time or a display's compositor.
- `logo` loads the lab's logo page (`?scene=logo&framed`) with the word on the
  page and in the scene. Its carried motion writes ancestor styles on every
  frame while the page presents the word, which wakes the page slot's
  device-grid hook on every frame. Each round loads every variant once, in an
  order rotated by round, with the tuning panel open in every load: `off`
  without the hook, `old` reading every ancestor once per slot with the logo
  writing its ancestor styles while the scene presents, `shared` reading an
  ancestor that several slots share once per pass, and `now` as shipped. `VARIANTS` narrows them. It prints each variant's paired
  difference from `old` with a 95% t interval over rounds. The served copy
  also times each read the hook makes. It records
  animation-frame callbacks, the hook's reads and their main-thread time,
  and main-thread task, script, style and layout time per second. It does
  not measure GPU time or a display's compositor.
- `shell` loads each demo in `DEMOS` (default genie, knobs, plume) in the site
  shell with the bar's 3D wordmark as shipped (`3d`) and with its SVG alone
  (`static`, a served patch of `MunariLogo.tsx`), in an order rotated by
  round. Each load records when the cover lifted, the demo's first presented
  frame, the wordmark's first drawn frame, the WebGL and WebGPU contexts each
  document created, and main-thread and GPU-process time over the first 6 s.
  Then it sweeps the pointer across the demo for `WINDOW_MS` twice: once with
  a move over the bar each second, which keeps the wordmark awake, and once
  after 7 s without input, when the wordmark rests. The wordmark's rest clock
  wakes when it mounts, so the first 6 s include its morphing. Each window
  records the intervals between the demo frame's animation frames (an
  interval over 1.5 frames at 60 Hz counts as missed; this counts skipped
  ticks only and has not been shown to fire headless), the demo's presented
  frames, the
  wordmark's animation-frame callbacks, main-thread task time, and GPU and
  renderer process CPU time. It prints each `3d` row's paired difference from
  `static` with a 95% t interval over rounds. `SERVE=build` builds the lab
  for production with the same patches and serves it with Vite's preview
  server; under the default dev server, load times include unbundled module
  requests a production build does not make.
- It uses the same launch flags as `idle-zero`, plus
  `--enable-webgpu-developer-features` for unquantized timestamps.
