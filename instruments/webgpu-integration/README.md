# WebGPU integration diagnostic

`node instruments/webgpu-integration/run.mjs` watches the native WebGPU commands that three sends for one object, and how a renderer cleans up. It has no Surface in it, and it is a diagnostic, not a gate. Run it with no other GPU work.

It needs a global `agent-browser`. `CHROME_PATH` picks Chrome, and `WEBGPU_S0_OUTPUT` sets the output folder. A missing WebGPU fails the run.

The run fails when a control shows the wrong color. It exits 0 even when it could not tell which source a cached pipeline used.

It does not show that a shader sampled the source, that a frame reached the screen, or that input, WebGL 2 and device loss work.
