# instruments

Browser acceptance checks, measurement tools, and their fixtures. Each runnable
entry states its purpose and how to run it; shared helpers do not need a separate
command. The [test retention rules](../AGENTS.md#conformance) apply here too.

Use the [task-to-owner guide](../docs/agent-workflow.md#route-the-task-to-its-owner)
to choose the smallest decisive check. `package.json` owns available commands;
the workflows in `.github/workflows/` own CI membership. Keep GPU runs serial and read
each result: a successful capability skip leaves that behavior untested.
The [common evidence envelope](../docs/agent-system-plan.md#evidence) is a
proposed addition to these probes, not a format they all produce today.

## Gates and probes

A `gate:` script is an acceptance check. It exits non-zero when the behavior
it names breaks, and a deliberate fault of that behavior must make it fail. A
`probe:` script measures, diagnoses or reproduces; read its output, because
a zero exit can mean only that it ran. A probe that CI runs is held to the
gate standard.

A gate that declares its faults beside their definitions (a `faults.mjs`
or `*Faults.mjs` module) can run one under `npm run gate:fault -- <gate>
<fault>`. The gate runs as usual and exits 1; gate:lab-interactions runs
only the cases the fault names. The runner then reads
the gate's report of each case and passes only when every case the fault
names failed with the failure it declares, and no other case failed. CI runs
one such fault for frame pacing, finish-body, consumer, input regions and
pad transitions, so a check that stops observing its fault fails CI.
`faultGates.mjs` lists the gates.

gate:gpu judges its own faults. `GPU_RUNTIME_FAULT=<fault> npm run gate:gpu`
runs only the cases that fault names, and passes when each failed with the
failure it declares (`gpu-runtime/gpuRuntimeFaults.mjs`). `npm run
gate:gpu-faults -- <k>/<n>` runs every fault of one shard. CI's gpu-faults
job runs both halves, each on its own runner beside gpu-gates.

CI runs some gates and probes, not all. The workflows in `.github/workflows/`
are the list; `rg -Io 'npm run [a-z0-9:-]+' .github/workflows | sort -u` prints
it. Every gate script and declared fault CI does not run is in
`ci/localOnly.ts` with the reason, and `ci/wiring.test.ts` fails when one is
in neither. A gate CI does not run, such as `gate:native-pointer`, runs only
when someone runs it, so run it yourself before a change to the behavior it
checks lands. The task-to-owner guide names the gate for each area.

In CI each gate step runs through `ci/attempts.mjs`: a failed attempt runs
once more and warns "Passed on retry" if it passes. A fault check runs once.
Each job's `gate-results-*` artifact holds every step's record and each failed
attempt's output and temporary files. Each workflow's `required` job, the
check branch protection requires, fails unless every job passed.
[ci/README.md](ci/README.md) says how to repeat one gate 30 times.

## Per-probe guides

[probes.md](probes.md) lists each probe and gate with what it checks and how to run it.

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
It runs on gpu and on cpu canvas storage. CI runs it in the
knobs-pad-input-regions job.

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

## lift-latency

`npm run probe:lift-latency` times a lift from the request to the scene on
the handoff fixture, with its bar's animation and without it, in paired
lifts on one page, on both entries, both capture engines and DPR 1 and 2.
It fails when the median paired difference, animated minus not, exceeds one
frame: the frame a snapDOM capture waits for pending pauses to land
(decisions.md #66). The first pair on each page is a warm-up and is not
measured. Under `LL_FAULT=settle-late` a snapDOM
row must fail and every native row pass. Method and limits open `lift-latency/run.mjs`.
Local only.

## gpu-pad

`npm run probe:gpu-pad` checks that a `/gpu` card on the default material,
a custom material or a finish draws its outline and CSS shadow from its
padded store, flat and bent (decisions.md #97), and that `fadeCssShadow`
drops the CSS shadow from a lifted card and keeps the outline (decisions.md
#103). It prices both against a card without them. Its method and limits
open `gpu-pad/run.mjs`. Local only.

`npm run probe:gpu-pad-transitions` records every page frame while a
padded card switches to a custom material, grows its shadow at rest, and
changes its chrome while lifted with `fadeCssShadow`, on both engines. Every
page frame from before the change to the end must be recorded (a skipped one
refuses the recording, which is made again up to three times, then the probe
fails), and every frame after the change must match the picture before or
after it. `GPT_FAULT=drop-frame` drops one page frame to check that.
`GPT_STEPPER=3` runs the `/gpu` cases on `frameloop="manual"`, stepped
three times in each page frame (decisions.md #60). Its slide
cases check that a moving shadow never clips, on both bindings, and that a
live native card moves on every page frame, while the shadow grows, turns
back halfway, overshoots its last keyframe, and follows a custom property
an ancestor transitions. `GPT_FAULT=static-reach`, `shrink-hold`, `overshoot`
and `custom` each break one part of the reach, which must fail those cases.
Its method and limits open `gpu-pad/transitions.mjs`, and
`gpu-pad/transitionFaults.mjs` lists each `GPT_FAULT`. CI runs it in the
knobs-pad-input-regions job, then runs its `reverse-still` fault on snapDOM.

`npm run probe:chrome-measure-cost` prices `measureSurfaceChrome` on a card
at rest, during a box-shadow transition, an overshooting one, and a
custom-property transition on an ancestor, against a card without chrome.
It reports the time of a repeated call, of the first call on each new
transition, and of a call beside each page frame, as medians with 95%
bootstrap intervals, and checks that each outset covers its motion. It
first reports how long the reach that `measureSurfaceChrome` loads on
demand took to land. It needs a cross-origin isolated page for fine timers. It leaves out
pages with many animations and the Safari engine. Its method opens
`gpu-pad/measureCost.mjs`. Local only.

## element-surface-cost

`npm run probe:element-surface-cost` prices an `ElementSurface` (decisions.md
#124) on the fixture page `gate:gpu` checks it on. It measures the time from
attaching the Surface to its first drawn frame over 10 loads at DPR 2. It also
measures the main-thread time an attached Surface adds per frame against the
same page with it detached, in alternating blocks, while the page is idle,
scrolls inside the canvas's window, and moves the element with an animation.
`ELEMENT_SURFACE_COST_ENGINE=snapdom` measures the snapDOM engine. It leaves
out GPU time and a page with more than one Surface. Local only.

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

## layer-phase

Which styles make Chrome paint an element's content at its layout position
rounded to a device pixel, rather than at the layout's sub-pixel phase, at a
real device scale of 1 and 2. Run `npm run probe:layer-phase`. It places a box
with text and an input at quarter device pixel phases under each style, and
prints the plain box each one matches pixel for pixel. It asserts nothing.
platform.md #51 records the result, and the element copy's placement follows
it (decisions.md #123); `probe:element-capture`'s `layer-*` targets check the
copy against it.

## native-pitch

At what pitch Chrome's native capture replays an element into a canvas at a
real fractional device scale. Run `npm run probe:native-pitch`. At device
scales 1.25 and 1.75 it replays three boxes into canvases whose store is cut
at the device scale and whose CSS size is the box, the exact size, or up to
1% larger, and into canvases cut at densities 1.5 and 2. It prints the pixels
each device-scale canvas differs from the page on, a fit of bar positions
against CSS x, and where the last bars land off the device scale. It asserts
nothing. platform.md #55 records the result beside a fractional box at
device scale 1 that `gate:gpu` measured, where the law differs.

## canvas-rect-read

What a scene pays to read its canvas's client rect once a frame, the read
`getCanvasViewport` makes, measured in Knobs, Genie, Gallery, Candidates,
Plume, Crystal and Marble Hand while the pointer moves. Run
`npm run probe:canvas-rect-read`; `RECT_READ_SCENES` picks scenes. It prints
the mean, 95% interval, p99 and maximum in µs and asserts nothing. On m2
(2026-12-12, Chrome 159) the read after the frame cost 1 to 8 µs per frame, with
the upper end of the 95% interval at 11 µs. Chrome coarsens
`performance.now` to 100 µs on a page that is not cross-origin isolated, so
single reads are 0 or 100 µs and only the means carry information.

## scene-density

Whether Genie's minimized window captures and Flight's floating card follow a
device pixel ratio change from 1 to 2 without an unrelated re-render
(decisions.md #44). Run `npm run probe:scene-density`. It fails when a scene
keeps the old scale. With `SCENE_DENSITY_FAULT=render-read` it serves both
scenes reading `window.devicePixelRatio` at render and passes only if both
keep the old scale. Chrome's emulated scale fires no media-query change, so
the probe dispatches a resize event instead; a real move between displays is
not exercised.

## flight-airborne-cost

What a Flight frame costs the main thread with one card in the air and with
four. Run `npm run probe:flight-airborne-cost`. Each trial loads the page and
crumples one card or four; trials run in ABBA pairs after a warm-up pair. It
reports, per count, the mean frame-callback time over frames that show every
card in the air, the longest such frame, and the crumple's whole main-thread
time per rendered frame, each with a 95% t-interval, and the paired cost of
three added cards. It is a diagnostic with no pass threshold; it fails only
when a trial saw too few frames with every card in the air. It leaves out GPU
and compositor time, display pacing, pointer-driven flights and a lift's first
frame, and runs the dev build in one browser launch; the preamble says which
way each limit moves the result.

## anchor-measure-cost

What the anchor measurement costs each paint when it reads the DOM
(decisions.md #136), timed inside the served `domTextureSource.ts` in Knobs,
Genie, Controls, Plume, Review notes and Tear-off planner on both capture
engines while the viewport sweeps. Run `npm run probe:anchor-measure-cost`;
`ANCHOR_COST_SCENES`, `ENGINES` and `SWEEPS` narrow it. The page is
cross-origin isolated, so `performance.now` reads to 5 µs. It prints, per
scene and engine, the mean, 95% interval, p99 and maximum in µs for paints
with and without anchors, and asserts nothing. On m2 (2026-12-18, Chrome 159)
paints with anchors cost a mean 30 to 120 µs and at most 460 µs, and paints
without 3 to 5 µs. It leaves out subtrees larger than 180 elements, deeper
ancestor chains and reads under a pose the measurement refuses.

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
