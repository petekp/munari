# instruments

Browser checks, measurement tools and their fixtures. The [test retention rules](../AGENTS.md#conformance) apply here too.

[probes.md](probes.md) has one line for each check: its command and what it checks. The method, settings, faults and limits are in the opening comment of the check's runner, or in its folder's README. A new check adds its line to `probes.md` and writes the rest in its own folder.

`CHROME_PATH` picks Chrome for most runners, and `HEADED=1` often shows it. Run one GPU check at a time.

## Gates and probes

A `gate:` script is an acceptance check. It exits non-zero when the behavior it names breaks, and a planted fault of that behavior must make it fail. A `probe:` script measures, diagnoses or reproduces. Read its output, because a zero exit can mean only that it ran. A probe that CI runs is held to the gate standard.

A check that needs HTML-in-canvas skips with exit 0 when Chrome lacks it. `STRICT_CAPABILITY=1` makes that a failure. A skip leaves the behavior untested.

A result needs the scenario it claims, working measurement, and assertions about the behavior. Missing samples or a missing capability leave it unverified. A timing describes one machine, browser and viewport.

## Faults

`npm run gate:fault -- <gate> <fault>` runs one fault that a gate declares in a `faults.mjs` or `*Faults.mjs` module. It passes only when every case the fault names failed in the way it declares, and no other case failed. `faultGates.mjs` lists the gates.

`gate:gpu` judges its own faults. `GPU_RUNTIME_FAULT=<fault> npm run gate:gpu` runs only the cases that fault names. `npm run gate:gpu-faults -- <k>/<n>` runs every fault of one shard.

## What CI runs

The workflows in `.github/workflows/` are the list. `rg -Io 'npm run [a-z0-9:-]+' .github/workflows | sort -u` prints it.

`ci/localOnly.ts` lists every gate and declared fault CI does not run, with the reason. `ci/wiring.test.ts` fails when one is in neither place, when a check reads a `*FAULT` setting no declared fault sets, and when a new check has no planted fault. Run a local-only gate yourself before a change to what it checks lands.

In CI a gate step runs through `ci/attempts.mjs`: a failed attempt runs once more, and warns "Passed on retry" if it passes. A fault check runs once. Each job's `gate-results-*` artifact holds the record of every step and the output of each failed attempt. [ci/README.md](ci/README.md) says how to repeat one gate many times.

## WebGPU and the WebGL 2 fallback

`SurfaceCanvas` draws with WebGPU when the browser offers an adapter, and with WebGL 2 otherwise. Runners that draw a scene launch Chrome with the flags in `webgpuChrome.mjs`. On Linux those flags render in software through SwiftShader, because Linux Chrome without them loses the WebGPU device on the first canvas frame.

`MUNARI_BACKEND=webgl2` checks the fallback: Chrome then offers no adapter. `plume`, `light`, `heading-edges`, `postcard-paper`, `postcard-edges` and `postcard-paper-shadows` fail when another backend starts. `frame-surface` runs both backends itself and fails under this setting. `knobs-hz` prints the backend. Checks that measure WebGPU itself, such as `capture-upload-stall`, cannot run with it. If a check's guide says nothing about the backend, do not assume which one ran.

## House rules

- Scenes put their live state on a `window.__<scene>` hook, so a probe can read it.
- Read a canvas with `canvasPixels.ts` after `render()` returns, in the same task: after your own `render()` call, or from an `afterEachRender` callback. WebGPU cannot read the canvas during a draw, and a later task sees another frame. Values are premultiplied, and y runs from the bottom.
- Read a `SurfaceCanvas` only after a complete draw. It draws an object with nothing while its pipelines build (decisions.md #81). Skip draws for which `isCompleteDraw(renderer)` in `completeDraw.ts` returns false, or draw with `drawUntilComplete`. A canvas on demand draws only when asked, so a probe that waits for a draw also requests one.
- A probe that edits repo source declares each edit in its folder's `sourcePatches.mjs` and applies it with `sourcePatchPlugin` or `applySourcePatches`. `sourcePatches.test.ts` fails when a marker no longer occurs in its target. Match the file id the transform hook receives, because lab files are served as `/src/...`.
- A flight ends when its trace stops, never when a poll returns null.
- A sharpness check must also check position. A texture in the wrong place at the wrong size passes a check of edges alone.
- To tell "the shader never ran" from "nothing was sent to it", force the uniform inside the render wrapper.
