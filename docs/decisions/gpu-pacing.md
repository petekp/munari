# Decisions: GPU work a canvas queues

Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="116"></a>

## #116 — A canvas keeps at most two frames of GPU work queued

A `SurfaceCanvas` on either binding draws only while fewer than two submitted frames are unfinished on the GPU (`MAX_FRAMES_IN_FLIGHT`, `transfer/framesInFlight.ts` in core). Two keep a fast GPU at full rate: one runs while the next is recorded. Without a limit, a slow GPU piles up work. The picture then lags input by the whole queue, and Chrome's compositor can block the page's main thread behind it: 2.1–3.3 s on SwiftShader (Chrome 159, m2, 2026-12-11). The limit bounds how much work queues, not how long one frame takes, so a slow enough frame still blocks.

The limit is checked when a frame is about to draw. Checked when a frame was asked for, a frame that asks for the next while it draws let three queue. A held frame waits for one to finish and then for the next animation frame, and `getGpuHostStats().framePending` is `true` meanwhile. A canvas is idle only when no frame is pending.

On WebGPU a frame is finished when `device.queue.onSubmittedWorkDone()` resolves. WebGL 2 has no such callback, so the tracker inserts a fence after each frame. It reads the fences once per animation frame, and again before it holds the root. Polling alone held a finished root for an extra refresh and drew 40 of 60. On three.js, `canvasFrame.ts` marks a held root inactive, which R3F skips, and invalidates it when a frame finishes.

A removal's draw may queue one frame past the limit (#126).

`gate:gpu` runs `framePacingCheck.mjs` on both bindings and on WebGL 2 with a GPU that reports each frame 150 ms late. `canvasFrame.test.tsx` checks the holds.

### Gates wait by canvas progress

Pacing makes an animation take longer on the wall clock when the GPU is slow. So a GPU gate waits by the canvas's own progress (`instruments/gpuSettle.mjs`). A wait fails when the canvas clock passes its budget, 6000 ms by default, or when the canvas draws no frame for 30 s. The longest gap measured under load was 14.6 s. Waits on page mount, focus and click handlers keep wall-clock timeouts.
