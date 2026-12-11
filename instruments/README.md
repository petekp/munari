# instruments

Browser acceptance checks, measurement tools, and their fixtures. Each runnable
entry states its purpose and how to run it; shared helpers do not need a separate
command. The [test retention rules](../AGENTS.md#conformance) apply here too.

Use the [task-to-owner guide](../docs/agent-workflow.md#route-the-task-to-its-owner)
to choose the smallest decisive check. `package.json` owns available commands;
`.github/workflows/ci.yml` owns CI membership. Keep GPU runs serial and read
each result: a successful capability skip leaves that behavior untested.
The [common evidence envelope](../docs/agent-system-plan.md#evidence) is a
proposed addition to these probes, not a format they all produce today.

## Per-probe guides

- [Public API, postcard, and text clarity](api-all-demos/README.md)
- [Glass effects](glass-effects/README.md)
- [Shared light across a composed material layout](shared-light-layout/README.md)
- [Paired capture handoff](paired-capture/README.md)
- [Handoff fidelity](handoff-fidelity/README.md)
- [Light and Postcard demos](light/README.md)
- [Detail issue regressions](surface-textures/README.md)
- [capture-origin](capture-origin/README.md)
- [capture-engines](capture-engines/README.md)
- [capture-upload-stall](capture-upload-stall/README.md)
- [capture-copy](capture-copy/run.mjs). Run `npm run probe:capture-copy` to compare each warm capture canvas with the page pixels of the same box, which separates a capture difference from one the scene adds.
- [finish-corners](finish-corners/run.mjs). Run `npm run probe:finish-corners` to check that each finish body blends its rounded corners in the page's sRGB encoding: every channel of an arc pixel must give the same coverage.
- [shadow-mask](shadow-mask/run.mjs). Run `npm run probe:shadow-mask` to check that the silhouette shadow's mask pass covers a rounded corner within 20 levels of coverage supersampled 16x16, at device scale 1 and 2. It does not read the blurred shadow.
- [selection-copy](selection-copy/run.mjs). Run `npm run probe:selection-copy` to compare the selection that the /gpu lifting copy draws with Chrome's native selection of the same characters, across fonts, colours, sub-pixel phases, blocks at sub-pixel offsets inside their layer, and DPR 1 and 2. Any differing pixel fails, except up to four levels on a selected line's first and last device column, as gate:handoff-fidelity accepts (decisions.md #98). It compares page paint, not the canvas capture.
- [lift-recuts](lift-recuts/run.mjs). Run `npm run probe:lift-recuts` to count, per root lift and landing of the handoff fixture, the capture store's size changes and paints. It fails a handoff that re-cuts a store which ends at its starting size.
- [placeholder-rebuild](placeholder-rebuild/run.mjs). Run `npm run probe:placeholder-rebuild` to measure, on the gallery at DPR 1, the main-thread ms and sampled JavaScript KB per second that root page copies cost while the page holds the cards and during crossings. It asserts nothing, and it does not count the DOM nodes a clone creates or the capture a changed copy causes.
- [materials-entry](materials-entry/run.mjs). Run `npm run probe:materials-entry` to record every page frame of the switch to gpu-studio's materials tab, cold and warm, on both engines at DPR 1 and 2, for each `SurfaceReveal` entry (decisions.md #108). With the default entry a card may show only the previous tab, the empty background or its settled look. With `keepPrevious` it may show only the previous tab or its settled look, and so may the whole stage. With `maxWaitMs={0}` its first look after the press must be its page look, then its settled one, and no third. The page look is recorded first, on each engine and scale, in a page where no materials card lifts. Each page load also clicks the materials tab and then the flight tab at once. That switch must end on the flight tab, and with `keepPrevious` never leave it. Each deliberate fault must fail every switch it targets, by the rule it names. `reveal-early`, `previous-draws`, `page-body-lift` and `page-hidden-lift` must fail on pixels. `bounce-hides` must fail on React's duplicate-key error, because the Stage images miss the content it hides; `SurfaceReveal.test.tsx` checks that content. It prints, without asserting, how many frames and ms the switch takes to settle. Cards are judged on their page boxes, so a card drawn outside its box is not seen.
- [lift-cover](lift-cover/run.mjs). Run `npm run probe:lift-cover` to count, on every submission of the /gpu entry, the Surfaces whose page copy another Surface's color-written card covers while the hidden one is stacked above it. `coverCases.ts` names the three cases: a card lands while the one above still lifts, a card that already landed covers one lifting above it, and a card covers one held on the page. `MODE=survey` loads each /gpu lab scene, clicks its tabs, hovers and clicks its Surfaces and scrolls, then reports how many loads show each case; it asserts only that submissions were recorded. `MODE=fixture` switches gpu-studio to its materials tab with the page-first entry, where Glass Refract sits over Backdrop Signal. Without a fault, and under the `late-glass` stress that makes the glass land last, no case may show (decisions.md #111). Each deliberate fault must show its case on that pair in every switch, and no case it does not declare. The `failed-glass` stress rejects the glass's material, and the card below must land without waiting. The `stalled-glass` stress lifts the glass for 8 s, and the card below must wait its own 2 s bound, however long the glass has lifted. `slow-stalled-glass` does the same at about 4 frames a second, where the bound must still be timed in ms (decisions.md #114). In `slow-finish` the glass's finish module loads 750 ms late (decisions.md #111). Both modes print the landing law's time per submission and how long each Surface it withheld waited. Coverage is the card quad's bounding box; shadows, pads, aprons and deformed meshes are not counted. A Surface that submitted nothing is ranked where its card would sort at rest, and a tie is reported as unranked. It does not record the R3F entry.
- [resize-sharpness](resize-sharpness/run.mjs). Run `npm run probe:resize-sharpness` to score every screencast frame after a Surface grows half a pixel in the scene, on both bindings and engines, against the page it lands on. After the first changed frame, which may hold the carried old raster, every frame must match, and one must match before the 100 ms settle cut. Each case also runs on a form whose outline paints outside its box, so its capture is padded (decisions.md #97). Device scale 1 only.
- [idle-zero](idle-zero/README.md)
- [idle-render](idle-render/README.md)
- [lens-mesh-cost](lens-mesh-cost/run.mjs). Run `npm run probe:lens-mesh-cost` to measure the main-thread ms per frame that the fisheye, slider and gpu-studio lens scenes spend while their lens sweeps, and the main-thread ms before each scene's first presented frame. `ROUNDS` and `DPR` set the repeats and device scale. It asserts nothing and reads no GPU time.
- [deform-mesh-cost](deform-mesh-cost/run.mjs). Run `npm run probe:deform-mesh-cost` to measure, in Node, the ms each CPU-deformed scene mesh (genie, gpu-studio genie, tear planner, frontier peel, postcard paper, review notes wrapped and peeling) spends per deform at the segment counts its scene declares, at rest (a pose that moves no vertex) and moving. `REPEATS` sets the runs. It asserts nothing and leaves out the browser's upload of the positions.
- [page-layer-cost](page-layer-cost/README.md)
- [frame-surface](frame-surface/README.md)
- [logo-first-press](logo-first-press/README.md)
- [genie-film](genie-drain/README.md)
- [genie duplicate drag](genie-drain/README.md)
- [genie shadow handoff](genie-drain/README.md)
- [Screencast recording](screencastRecording.md)
- [Video Surface handoff](gpu-flight-handoff/held-input.mjs). Run `node instruments/gpu-flight-handoff/held-input.mjs` for page input, the first GPU video frame, and native fallback resource checks. Timings begin with decoded media and a ready renderer. Warm-up step time ends at submission and excludes GPU completion.
- [genie pose flash](genie-drain/README.md)
- [genie restore flash](genie-drain/README.md)
- [knobs-hz](knobs-hz/README.md)
- [api-instance lifecycle](api-instance/README.md)
- [knobs-resize](knobs-resize/README.md)
- [dom-surface-demand](dom-surface-demand/README.md)
- [texture-uploads](texture-uploads/README.md)
- [degraded](degraded/README.md)
- [lab-interactions](lab-interactions/README.md)
- [genie-film-reorder](genie-drain/README.md)
- [lifting-pointer](lifting-pointer/README.md)
- [fisheye-pointer](fisheye-pointer/README.md)
- [slider-drag](slider-drag/README.md)
- [gallery-pointer](gallery-pointer/README.md)
- [refraction-arriving](refraction-arriving/README.md)
- [crystal-pointer](crystal-pointer/README.md)
- [plume](plume/README.md)
- [marble-hand](marble-hand/README.md)
- [hold-object-keys](hold-object-keys/README.md)

Set `HELD_INPUT_VIDEO_URL` to a repository clip served by the fixture’s Vite server to replay the first-frame check.

```sh
HELD_INPUT_VIDEO_URL=/.scratch/verify/fixture-4k.mp4 node instruments/gpu-flight-handoff/held-input.mjs video-pixels
```

Run `node instruments/gpu-flight-handoff/surface-status.mjs` to check per-Surface reasons, recovery, callback replacement, and status delivery when the renderer chunk cannot load.

## Test result validity

An acceptance result needs the requested scenario, a healthy observer, and
actual assertions about the claimed behavior. Shared scorer tests exercise
known good and faulty input. Browser controls must also demonstrate that the
fault reached the rendered output. Missing samples, invalid framebuffers, or
an unavailable required capability leave the result unverified.

The source-revision, browser, viewport/density, and selected cases bound a
measurement. A local timing report is not a portable performance guarantee.
The current command and case map is in the [API guide](api-all-demos/README.md).

## WebGPU and the WebGL 2 fallback

`SurfaceCanvas` renders with Three's `WebGPURenderer`, which uses WebGPU when
the browser offers an adapter and WebGL 2 otherwise. Every runner except
`capture-origin` launches Chrome with the flags in `webgpuChrome.mjs`.
`capture-origin` reads only 2D capture canvases, so it launches without
them and ignores `MUNARI_BACKEND`. `light` also leaves them out for its
no-GPU pass, which disables both WebGPU and WebGL. On Linux those flags render in
software through SwiftShader, because Linux Chrome without them loses the
WebGPU device on the first canvas frame.

Run any runner with `MUNARI_BACKEND=webgl2` to check the fallback. Chrome
then offers no adapter, so Three starts WebGL 2, as it does for a browser
without WebGPU. `light`, `heading-edges`, `postcard-paper`,
`postcard-edges`, `postcard-paper-shadows`, and `frame-surface` fail when a
backend other than the requested one starts. `knobs-hz` prints which backend
started. The other runners do not check it. `frame-surface` runs both
backends itself, so it fails under `MUNARI_BACKEND=webgl2`: its WebGPU run
gets no adapter.

WebGPU cannot read the canvas during a draw. Fixtures read pixels with
`canvasPixels.ts` after `render()` returns, in the same task. Its values are
premultiplied and its y runs from the bottom, as `gl.readPixels` returned
them, and `gpuErrors()` stands in for `gl.getError()` on both backends.

## Flexible postcard

The edge, paper and paper-shadow probes are described in
[postcard-paper/README.md](postcard-paper/README.md).

## genie-first-flight

Measures what Genie's first flights after a page load spend, and where.
`npm run probe:genie-first-flight`. Its [guide](genie-first-flight/README.md)
lists the modes, outputs and limits.

## gpu-scroll-sync

`/gpu` scroll windowing and residency (decisions.md #86), in CI's `gpu-gates`
job. `npm run gate:gpu-scroll-sync`. Its [guide](gpu-scroll-sync/README.md) lists
the checks and says why Linux and macOS record differently.

The [mobile touch probe](gpu-mobile-touch/README.md) measures the first tap
from a fresh navigation and sustained touch scrolling across live video cards.
It reports which sampled rows were drawn by the GPU and which stayed on the page.

## shader-compile

Checks that the lab's shaders compile and link. `npm run gate:shaders`.
Its [guide](shader-compile/README.md) says what it hooks and what it covers.

## native-pointer

Local gate: the native pointer route and the scene meshes that park it
(decisions.md #39, #78). `npm run gate:native-pointer`. Its
[guide](native-pointer/README.md) lists the clauses and what it does not judge.

## native-cursor

Local probe: whether Chrome applies the CSS `cursor` of content the native
pointer route lifted (decisions.md #39). `npm run probe:native-cursor`;
`FAULT=1` forces the button's cursor to `default` and must fail. It counts
Chrome's `SetCursor` messages in a trace, so it reads the applied cursor
without a headed window. It runs on a three.js page and a `/gpu` page that set no route, so it
also checks that each binding's default lifts the content. Each page then loads
a covered layout, a stacking context below a canvas that takes pointer events,
where the route must relay and a click must still reach the button. The opening comment in
[run.mjs](native-cursor/run.mjs) explains the method.

## review-notes-occlusion

Local probe: a teapot's spout keeps real clicks off the note behind it, on both
capture engines, and prints what the test costs (decisions.md #78).
`npm run probe:review-notes-occlusion`. Its [guide](review-notes-occlusion/README.md)
says how it picks the point and what the fault check proves.

## chrome-over-canvas

`npm run gate:chrome-over-canvas`: page UI above a Surface canvas stays
clickable. Its [guide](chrome-over-canvas/README.md) has the method.

## Ink masks

`npm run probe:ink-masks`: the canvas ink behind Light's shadow and the
lamp's headline shadow matches the native heading's weight and contrast.
Its [guide](ink-masks/README.md) has the method and the fault it catches.

## Input regions

`npm run gate:input-regions` compares cached Controls captures with
fresh full captures. It requires exact RGBA equality and exercises clipping,
full-capture fallbacks, decode failures and disposal. The
[probe guide](input-regions/README.md) includes its deliberate placement fault.
It runs on gpu and on cpu canvas storage. CI runs it in the browser-gates job.

## Controls performance

`node instruments/performance/run.mjs` measures the actual Controls lab under
normal and throttled CPU execution. It records capture uploads, native-pointer
preparation, frame intervals and main-thread work across input and handoff.
The [benchmark guide](performance/README.md) describes paired Git baselines,
observer overhead and screenshot evidence. It is a local diagnostic with no
CI membership or portable speed threshold.

## Payload budget

`npm run gate:payload` measures the gzip bytes each public import costs a
consumer of the published package. Its [guide](payload/README.md) lists the
entries, the budget rule and the faults it was run against.

## pad-mesh

`npm run probe:pad-mesh` prices the pad mesh that draws a padded capture's
pad beside a custom material or a finish (decisions.md #97), and checks its
pixels against the page. Its [guide](pad-mesh/README.md) has the method,
results and limits. Local only.

## gpu-pad

`npm run probe:gpu-pad` checks that a `/gpu` card on the default material,
a custom material or a finish draws its outline and CSS shadow from its
padded store, flat and bent (decisions.md #97), and that `fadeCssShadow`
drops the CSS shadow from a lifted card and keeps the outline (decisions.md
#103). It prices both against a card without them. Its method and limits
open `gpu-pad/run.mjs`. Local only.

`npm run probe:gpu-pad-transitions` records every compositor frame while a
padded card switches to a custom material, grows its shadow at rest, and
changes its chrome while lifted with `fadeCssShadow`, on both engines. Every
frame must match the picture before or after the change. Its method and
limits open `gpu-pad/transitions.mjs`. Local only.

## gpu-external-video

`/gpu` external video bindings (decisions.md #85), local only. Its
[guide](gpu-external-video/README.md) lists the checks.

## gpu-video-first-frame

How long after a video can first be drawn its picture reaches a `/gpu` video slot's
canvas, for a build against a baseline build, with a held-back chunk as the fault
control (decisions.md #85), local only. Its
[guide](gpu-video-first-frame/README.md) lists the measurements and limits.

## gpu-video-import-cadence

Per-frame cost of `/gpu` external and copied video slots: imports, copies,
bind groups, CPU and GPU time, the per-tap cost of sampling `texture_external`
against a copy, and the copy's color and orientation against the external path
(decisions.md #85), local only. Its [guide](gpu-video-import-cadence/README.md)
lists the measurements and the faults it runs.

## device-scale

Where Chrome paints a box and a canvas that start between device pixels, at a
real device scale (`--force-device-scale-factor`) and at Puppeteer's emulated
one (`page.setViewport({ deviceScaleFactor })`). Run
`npm run probe:device-scale`. It prints rows and asserts nothing.
platform.md #39 records the result. A gate that checks device-row placement at
scale 2 needs a real device scale.

## scene-density

Whether Genie's minimized window captures and Flight's floating card follow a
device pixel ratio change from 1 to 2 without an unrelated re-render
(decisions.md #44). Run `npm run probe:scene-density`. It fails when a scene
keeps the old scale. With `SCENE_DENSITY_FAULT=render-read` it serves both
scenes reading `window.devicePixelRatio` at render and passes only if both
keep the old scale. Chrome's emulated scale fires no media-query change, so
the probe dispatches a resize event instead; a real move between displays is
not exercised.

## House rules

- Scenes hang their live state on a `window.__<scene>` hook so a probe
  can interrogate them from the console.
- Read the canvas with `canvasPixels.ts` after `render()` returns, in the
  same task: directly after your own `render()` call, or from an
  `afterEachRender` callback. Reads from a later task see a different
  frame, and they have blamed the wrong code before.
- Read a SurfaceCanvas only after a draw that held nothing back. It draws an
  object with nothing while its pipelines build (decisions.md #81), so a read
  keyed to a frame count or a delay can see an incomplete draw. Skip draws for
  which `isCompleteDraw(renderer)` in `completeDraw.ts` returns false, or draw
  with its `drawUntilComplete`. A demand canvas draws only when asked, so a
  probe that waits for a draw also requests one. `npm run lint` rejects a read
  gated only by a frame count (`instrument-capture/no-frame-count-capture`).
- A probe that edits repo source for a measurement declares each edit in its
  folder's `sourcePatches.mjs` (shape in `sourcePatches.mjs` at this level)
  and applies it with `sourcePatchPlugin` or `applySourcePatches`.
  `sourcePatches.test.ts` fails when a marker no longer occurs in its target
  file, and when a plugin edits source without the shared shape. Match the id
  the transform hook receives; a probe that routes by served URL must resolve
  the URL to the file first, since lab files are served as `/src/...`.
- A flight ends when its trace stops, never when a poll returns null;
  the flight reference outlives the flight.
- Crispness checks must be position-aware: a texture landing in the
  wrong place at the wrong size passes a naive sharpness check.
- To bisect a dead effect into "the shader never ran" versus "the
  driver never sent anything", force the uniform inside the render
  wrapper.
