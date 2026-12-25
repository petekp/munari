# Idle work

`npm run gate:idle-zero` checks that a page at rest does no work:

- Quiet Surfaces paint nothing, with live updates off and on. A later DOM change must paint.
- A `SurfaceCanvas` with the default `frameloop` draws no frame and runs no animation-frame callback ([#87](../../docs/decisions/canvas-frames.md#87)). A DOM change, a resize and a half-pixel layout shift must each draw.
- The shared placement observer asks for no animation frame at rest, and still reports each way a box can move ([#42](../../docs/decisions/surface.md#42)).

It counts paints, frames and callbacks, not GPU time.

`IDLE_ZERO_FAULT` plants a fault that must fail the gate: `poll`, `traps`, `mutations`, `three-field`, `three-step` or `prewarm-presenter`. The gate also requires a page with `frameloop=always` to draw, so a counter that counts nothing fails.

The Chrome flags are part of the measurement. A window in the background stops painting, which would pass for the wrong reason.
