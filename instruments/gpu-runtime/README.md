# gpu-runtime

`npm run gate:gpu` is the browser acceptance gate for `@petepetrash/munari/gpu`.
The opening comment in [run.mjs](run.mjs) lists what it verifies, and
[gpuRuntimeFaults.mjs](gpuRuntimeFaults.mjs) declares its faults. The
[instruments README](../README.md) says how to run one fault or a shard of them.

## webgl-queue

Run `node instruments/gpu-runtime/webglQueue.mjs` to count, on lab scenes with
`navigator.gpu` hidden so three.js falls back to WebGL, the frames the page
drew that the GPU has not finished, with fences, and the longest gaps between
animation frames. `GL=swiftshader` (the default) renders through SwiftShader
and `GL=default` through the machine's GL; `COST=1` instead times the page's
own fence calls, which on a three.js root are #116's pacing. It reports and
does not fail; `gate:gpu`'s pacing check is the acceptance check.
