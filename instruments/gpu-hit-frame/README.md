# gpu-hit-frame

Probe: whether a click on a moving `/gpu` Surface hits the mesh of a frame
that is not on screen yet. `npm run probe:gpu-hit-frame`.

The pointer gate (`packages/react/src/gpu/gpuPointerGate.ts`) raycasts the
CPU mesh that the latest `onFrame` deformed. A canvas may keep two
submitted frames unfinished on the GPU (decisions.md #116), so during motion
a press can land on geometry one or two frames ahead of the pixels.

The probe opens gpu-studio's fisheye tab at DPR 2 and sends the pinned lens
between rows 4 and 23 on each trial. A random count of frames into the
spring's travel, it moves a real mouse to a random height in the queue, waits
a random 0 to 34 ms, presses, and releases 30 to 90 ms later. A wrapper on
`GPUQueue.prototype.submit` tags each submission with its frame and the lens
that frame drew, and marks the frame finished when `onSubmittedWorkDone`
resolves. At each trusted `pointerdown` and `pointerup`, before the gate's
listeners run, the page records:

- the render count, the newest GPU-finished frame and the frames between them;
- the row under the pointer for the latest lens, the newest GPU-finished
  lens, and the lenses one and two frames behind the latest
  (`__gpuStudio.fisheyeRowAt`);
- the row the raycast hit, from the relayed event's target, and the row the
  relayed click activated.

A press counts as moving when the latest frame drew the lens somewhere the
frame before it did not. The probe exits non-zero only when the measurement
is not valid: fewer than 50 moving presses at a throttle rate, the raycast row
matching the latest lens's row in fewer than 95 % of presses, a latest frame
tagged with another lens, or a page error. Read its output for the rates.

`TRIALS` (default 100) sets the presses per CPU throttle rate, `THROTTLES`
(default `1,4`) the rates for `Emulation.setCPUThrottlingRate`, and
`HIT_FRAME_OUT` a path for every trial as JSON.

What it leaves out: no reference is exactly what is on screen. The page
learns a frame finished only when `onSubmittedWorkDone` resolves on the main
thread, which can be later than the GPU finished it, and the compositor shows
a frame some time after that. So the probe prints the mismatch against the
newest frame the page has seen finish and against the frames one and two
behind the latest draw. Headless Chrome has no display, and its frames follow
its own begin-frame clock rather than a panel's refresh. The presses land at
a random height a random time after the lens starts moving, not where and
when a person would press. It presses one scene, with a mouse, and does not
check the Done button or hover.
