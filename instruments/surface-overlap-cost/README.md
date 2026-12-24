# surface-overlap-cost

Run `npm run probe:surface-overlap-cost` to measure what it costs the main thread
that a three.js Surface on the native pointer route asks which Surface takes the
pointer ([#145](../../docs/decisions/overlap.md#145)). It compares the question on and
off in one page load, with twelve moving cards side by side and stacked under one
point, and with the pointer at rest and moving. It fails when the stack leaves
more than the front card riding. `FAULT=1` turns the question off everywhere and
must fail. The opening comment in [run.mjs](run.mjs) explains the method and its
limits.

Measured 24 Dec 2026 on the M2 in headless Chrome 159 at DPR 2, over 24 pairs of
120 frames. The figures are main-thread milliseconds per frame, with the question
on minus off. GPU and compositor time are not in them.

| Cards | Pointer | Change | 95% interval |
| --- | --- | --- | --- |
| Side by side | At rest | +0.04 | -0.04 to 0.13 |
| Side by side | Moving | +0.04 | -0.09 to 0.16 |
| Stacked | At rest | -0.21 | -0.35 to -0.07 |
| Stacked | Moving | -0.55 | -0.67 to -0.43 |

With the question on, eleven of the twelve stacked cards are parked, which saves
more than the question costs.
