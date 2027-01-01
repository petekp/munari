# Decisions: motion while a canvas holds the content

Rules for the content's own motion across a handoff, and for how far each drawn frame moves scene motion. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="66"></a>

## #66 — Declarative motion stands still while a canvas holds the content

While a canvas holds a Surface's content, the content's CSS animations, CSS transitions and Web Animations that ran at the lift are paused. They resume where they stopped once the page holds the content again. Motion that starts during the hold runs, and its start and end ask for paints (#64). A held part published again with a new chrome or size keeps its pause, because its host publishes the new value before it retires the old. The reverse order paused whatever ran at that moment.

The pause is taken when the lift starts, before the capture is requested. Taken later, the content moved on between the capture and the hold.

A `live` part resumes on the frame the canvas first presents it. When the page takes it back, its animations go to the pose of the last capture the scene drew. So the scene's first frame shows the page's last pose, and the page runs on from the scene's last pose.

How the pause and the landing are made matters, and each alternative was measured and failed:

- The pause is left pending, so it lands on the next frame at that frame's pose. Completing it at `document.timeline`'s time steps the content back, because Chrome can draw a composited animation ahead of that time. A capture waits for pending pauses before it reads.
- A landing pauses each animation, sets the pose and calls `play()` in one task. Setting `startTime` from the timeline on the next frame ran on two or three frames of travel, and calling `play()` on the next frame held the pose a frame too long.
- The pause does not outlive the landing task. Kept longer, it left the capture's copy paused.
- A `/gpu` landing is dated by the upload its last draw sampled, not by the newest upload, which that frame may never draw.

A consumer's own `requestAnimationFrame` loop or `<video>` is outside this rule (#67).

`gate:handoff-fidelity` checks the motion fixtures and the travel between frames, with the faults `motion-landing-pause` and `motion-lift-behind`. `probe:gpu-pad-transitions` and `surfaceDomHold.test.ts` check the rest.

<a id="67"></a>

## #67 — Consumer clocks stop on `onFreezeChange`, before the capture

`onFreezeChange(frozen)` and `useFreezeSurface()` report the pause of #66. They turn on at the lift's first frame, before the capture, and off when the page holds the content again, also after an abandoned lift. For a Surface whose every part is `live` they turn off at the canvas's first presentation. A consumer with its own clock, such as a timer or a `<video>`, stops it on this signal, because `onPresentationChange` fires after the capture.

`/gpu` has neither signal, because no caller has needed one.

<a id="114"></a>

## #114 — Animations step by the time between frames, capped only after an idle canvas

Each drawn frame advances the canvas clock by the time since the previous frame, up to 100 ms. The first frame after an idle canvas advances it by at most one observed display frame — the rolling five-frame median of active intervals clamped to `[1000/240, 1000/30]` ms, defaulting to 33.3 ms before any active interval is observed — so an animation that starts there neither jumps by the idle gap nor jumps four frames on a 120 Hz display. `createFrameStepClock` and `frameStepMs` in core own the rule for both bindings and pass the step as `dtMs`, or in seconds to `useCanvasFrame`.

So an animation runs at real speed down to 10 frames a second. Below that it slows, and a 400 ms fade still draws at least four poses. A 33.3 ms cap on every frame was rejected, because every animation then ran slow below 30 frames a second. A canvas with `frameloop="always"` never idles, so its first frame after a hidden tab steps 100 ms.

Waits for an event use `performance.now()`, not summed steps: the capture wait (#65) and the landing wait (#111). Timed by summed steps, a slow canvas ran the 500 ms capture wait past the 2 s landing bound. Each check runs on a drawn frame, so a wait ends on the first frame after its bound.

`frameStep.test.ts` and `crossing.test.ts` check the rule, and `gate:gpu` checks both bindings (`frameStepCheck.mjs`).

<a id="158"></a>

## #158 — Surfaces on a WebGPU canvas share a sample for one draw

A moving thumb and the lens over it need the same pose. A separate animation loop can leave
both a frame behind. Advancing a spring in each Surface can step it twice.

On `/gpu`, the first `ctx.sample(read)` in an `onFrame` callback takes a time from
`performance.now()` after the upload phase. All readers on that draw get this time.
The first call for each function runs it. Further calls with that function return the same
value, including `undefined`, or throw the same error. A reader cannot sample itself.
A failed callback gives up its request for another frame. Other Surfaces can still draw.

Each canvas draw attempt owns its samples. Two manual steps of zero milliseconds get
separate samples, even if both clocks agree. Taking a sample neither requests another
frame (#87) nor proves one was submitted (#24). The canvas clock still follows #114.

`SurfaceRenderOrder.test.tsx` checks shared poses, tied clocks, failure and recovery.
