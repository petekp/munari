# Glass rendering cost

`node instruments/glass-performance/run.mjs` measures the GPU time of each pass of the real Glass demo. Every measured frame must have complete GPU timestamps, or the run fails. Run it with no other GPU work.

- `GLASS_DPRS` (default `1,2`), `GLASS_CPU_RATES` (default `1`), `GLASS_TRIALS` (default 1) and `GLASS_DURATION_MS` (default 6000) set the runs.
- `GLASS_OUTPUT` sets the output folder, `CHROME_PATH` picks Chrome and `HEADED=1` shows it.
- `GLASS_MODES` lists what to compare: `baseline`, `final-aa-off` (no antialiasing on the last pass) or `card-only` (no pill).
- `GLASS_SNAPSHOTS=1` also compares the pixels of one fixed frame. List `baseline` first. `card-only` is the control, and its pixels must differ.

GPU time (`renderGpuMs`) is the active-interval union of each frame's render passes via `passTimer.mjs`, while individual `passes[label].gpuMs` entries can overlap on tiled GPUs and sum to more than `renderGpuMs`. It leaves out idle gaps between passes, uploads, copies, cross-frame overlap, presentation and idle time. CPU throttling does not slow the GPU.
