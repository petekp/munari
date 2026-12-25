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
job runs four shards, each on its own runner beside gpu-gates.

CI runs some gates and probes, not all. The workflows in `.github/workflows/`
are the list; `rg -Io 'npm run [a-z0-9:-]+' .github/workflows | sort -u` prints
it. Every gate script and declared fault CI does not run is in
`ci/localOnly.ts` with the reason, and `ci/wiring.test.ts` fails when one is
in neither. It also fails when a check reads a `*FAULT` setting that no declared
fault sets, or a new check has no planted fault. A gate CI does not run, such as `gate:native-pointer`, runs only
when someone runs it, so run it yourself before a change to the behavior it
checks lands. The task-to-owner guide names the gate for each area.

In CI each gate step runs through `ci/attempts.mjs`: a failed attempt runs
once more and warns "Passed on retry" if it passes. A fault check runs once.
Each job's `gate-results-*` artifact holds every step's record and each failed
attempt's output and temporary files. Each workflow's `required` job, the
check branch protection requires, fails unless every job passed.
[ci/README.md](ci/README.md) says how to repeat one gate 30 times.

## Find a check

[probes.md](probes.md) has one line for each check: its command and what it
checks. The method, faults and limits are in the README of the check's folder,
or in the opening comment of its runner. A new check adds its line to
`probes.md` and writes the rest in its own folder, so this file holds only the
rules every check shares.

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
