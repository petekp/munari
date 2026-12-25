# Decisions: when a SurfaceCanvas draws

Rules for which part of the page a `SurfaceCanvas` draws, when it renders a frame, and when ambient motion rests. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="86"></a>

## #86 — The `/gpu` SurfaceCanvas draws a window of the page, and Surfaces near it stay resident

A `/gpu` `SurfaceCanvas` that wraps scrolling content covers the viewport plus `overscan` on each side, 320 CSS px by default. It is absolutely positioned inside the scrolling wrapper, so it scrolls with the page and a scroll needs no draw. It moves to a new anchor once the viewport comes within half the overscan of its edge, at most 160 px. A `position: fixed` canvas was rejected, because it trailed native scrolling by 66 px in `gate:gpu-scroll-sync`.

A Surface holds its GPU resources from `wake = max(2 × overscan, 640)` px of the viewport, and gives them up beyond `wake + max(overscan, 320)` px. The gap stops a reversing scroll from freeing and rebuilding the same Surfaces. A negative `overscan` turns both the window and residency off. A box with no size counts as near.

The default distances are not measured choices. `gate:gpu-scroll-sync` shows only that they work on its fixture.

The bands widen nested scrollers through IntersectionObserver `scrollMargin`. `rootMargin` widens only the viewport, so where `scrollMargin` is missing, a Surface in a nested scroller wakes late. Passing both doubles the band. Horizontal nested scrollers are unmeasured.

An offscreen Surface releases its capture even when a control inside it has focus. The browser can scroll to reveal a focused control as it moves, so the binding restores the scroll offsets.

<a id="87"></a>

## #87 — A SurfaceCanvas draws only when something asks for a frame

`frameloop` defaults to `'demand'` on both bindings, so an idle canvas draws nothing. Every package path that changes the picture asks for its own frame.

`useCarriedMotion` cannot, because it runs outside every canvas and does not know which one reads its sample. Give it a rest clock and call `useRestClock` in that canvas (#88), pass `frameloop="always"`, or invalidate from that canvas's `useFrame`. R3F's global `invalidate()` is not an option, because it throws on a root that has no renderer yet.

An author's animation calls `invalidate()` while it moves and steps by `useCanvasFrame`'s delta (#114). R3F's own `useFrame` delta carries a whole pause, so the `r3f/require-frame-step` lint rule rejects it. An integrator that needs a shorter step than 100 ms substeps.

A work claim, such as a capture, switches the canvas to `'always'` until the last claim ends. R3F's `setFrameloop` restarts its clock, so `settleFrameloop` keeps the elapsed time. Without that, each capture would jump time-driven shaders back to 0.

three's `WebGPURenderer` runs its own animation-frame loop for the renderer's life, and has no public way to stop it. `SurfaceCanvas` takes that step over and runs it once per canvas frame (`rendererFrames.ts`). The seam is private to three: the renderer's `_animation` field and its `start`, `stop`, `getContext` and `setContext`. If a release drops that shape, three's loop keeps running and `gate:idle-zero` fails. three's PR #35778 would replace the seam. TSL `deltaTime` then spans the time since the last drawn frame, including a rest. `/advanced` exports the same step as `takeRendererFrames(renderer)` ([scene content](../scene-content.md)).

`gate:idle-zero` requires no frame and no animation-frame callback at rest, with the faults `three-field` and `three-step`. `probe:idle-render` measures the cost by hand.

<a id="88"></a>

## #88 — Ambient motion rests after a pause without input

`createRestClock(options)` gives a scene a clock for motion that plays while nobody uses the page, such as a drift or an orbit. Its rate is 1 while someone uses the page. `restAfter` ms after the last input it falls to 0 over `fadeOut` ms, and the next input raises it over `fadeIn` ms. The clock's time is the exact integral of the rate, so motion slows to a stop and continues from there.

The defaults are `restAfter` 5000, `fadeOut` 1000, `fadeIn` 300, `reducedMotion: 'rest'` and `start: 'play'`. `fadeIn` is unmeasured. Under `prefers-reduced-motion` the rate stays 0 unless the app passes `reducedMotion: 'play'`. The lab's site bar uses `start: 'rest'`, because its wordmark otherwise added over a second of main-thread work to a demo's first 6 s.

`useRestClock(clock)`, inside a `SurfaceCanvas`, holds a work claim (#87) from an input until the rate reaches 0, then draws one last frame. `/gpu` exports its own, so a `/gpu` page rests without loading three.

Input is a trusted pointer, `wheel` or `keydown` event on the window. Synthetic events do not count, so a page cannot keep itself awake. Neither do `scroll` and `focusin`, which script can cause. A held pointer keeps the clock awake until it is released, by the rules in [lost-release.md](lost-release.md). `wake()` counts as input for activity with no event, such as audio.

Only ambient motion reads the clock. An animation that answers input keeps wall time and asks for its own frames. `useCarriedMotion(program, apply, { clock })` runs a carried motion (#30) on it.

The clock belongs to the scene, not the canvas, because one clock can move page DOM and canvas lights together, and one canvas can serve several scenes. An app that switches `frameloop` itself overrides the developer's mode, while a claim composes with other claims. No timer runs at rest: one that re-armed itself kept the main thread busy.

`restClock.test.ts`, `useRestClock.test.tsx` and `gate:stress-page` check this.

<a id="127"></a>

## #127 — A work claim that ends inside a frame asks for no further frame

On `/gpu`, a claim taken or ended before the frame submits its draws asks for nothing, because that frame already draws the new state. A claim that ends after the submit, or outside a frame, asks for one. While any claim remains, each frame schedules the next.

The capture wait of a lifting Surface drawn nowhere (#65) reads the frame's clock. With the wall clock it could end between two steps of one frame and leave the Surface lifting with no frame asked for.

`gate:gpu-scroll-sync` fails when a scroll of plain Surfaces draws more than 2 frames in all, counted from before the scroll until the canvas settles.
