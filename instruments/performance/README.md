# Form performance

`node instruments/performance/run.mjs` measures typing, resizing, idling and handoffs of the form in `../form-page`, at normal and throttled CPU speed. CI does not run it. It refuses to start unless four cores are idle. With 12 extra `yes` processes on the 12-core M2, the 4x input phase slowed by about 10%, and the unthrottled p95 did not change (headless Chrome 159, 2026-12-03).

- `PERF_TRIALS` (1 to 10, default 2), `PERF_CPU_RATES` (default `1,4`) and `PERF_ENGINES` set the runs.
- `PERF_BUILD_MODE=production` measures a production build.
- `PERF_OUTPUT` sets the results folder. `summarize.mjs` summarizes it.
- `PERF_BASELINE_REF` or `PERF_BASELINE_DIR` compares with another version, and `PERF_SOURCE_REF` measures one commit alone. Set at most one. Each version's packages run under this checkout's form page. The version must have `surfaceSourcePad.ts`, because the observer patches it.
- `PERF_MAX_FRAME_P95_MS` sets a limit. Without it, a pass says nothing about speed.

To find a cause, `PERF_PROFILE=1` profiles the page, `PERF_CAPTURE_STAGES=1` times each capture stage, `PERF_CAPTURE_DIAGNOSTICS=1` adds detail to the stages and needs them, and `PERF_GPU_DIAGNOSTICS=1` records GPU work. `PERF_FLUSH_CPU_RASTER=1` needs `cpu` storage and the stages. These slow the page, so compare timings only between runs without them. `PERF_ROUTE_TIMING=0` turns off the pointer route's timers.

`PERF_CAPTURE_STORAGE=cpu|gpu` forces the canvas storage for every version, so a comparison can use it.

Read the files a run saves with these scripts in `instruments/performance/`:

- `profile-summary.mjs <cpuprofile>`
- `trace-summary.mjs <trace.json>`
- `diagnose.mjs <results.json> <analysis.json>`, for capture stages
- `compare-images.mjs <first.png> <second.png>`

## Limits

- Input time ends when the new texture is uploaded, not when it is shown.
- CPU throttling does not slow the GPU.
- Stage times nest, so do not add them.
