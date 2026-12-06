# page-layer-cost

Local probe, not a CI gate. It measures what the layer on each Surface page
slot costs ([decision #89](../../docs/decisions/fidelity.md#89)): thread time
per frame while the page scrolls, the first frame after the Surfaces mount,
and memory, with 1, 10 and 50 Surfaces on one page.

```bash
STRICT_CAPABILITY=1 npm run probe:page-layer-cost
STRICT_CAPABILITY=1 PLC_COUNTS=50 PLC_PAIRS=10 PLC_OUT=.scratch/plc.json npm run probe:page-layer-cost
```

`fixture.tsx` holds N text cards, each a root-binding `Surface.HTML` resting
on the page, beside a `SurfaceCanvas`. The arm without the layer overrides
the library's `will-change: transform` with an `!important` rule, so both
arms run the same library code. `run.mjs` states the method and its limits
in its header. In short:

- One page load. Each count runs paired blocks, one per arm, alternating
  which arm goes first. Each block records its own trace.
- Each block asserts the arm took effect: the layer arm has at least N more
  layers than the other arm.
- Thread time is the union of each thread's top-level trace events, grouped
  as the renderer's main thread, its compositor thread, its raster workers,
  and the GPU process.
- Layers are counted, with the area of those that draw content (CDP
  LayerTree, device px). Memory comes from a memory-infra dump: the
  renderer's `cc/tile_memory` and the GPU process's `gpu` total.

## What it leaves out

- One machine. Headless Chrome draws to no display.
- The cards never enter the scene, so capture and scene rendering are
  absent from both arms.
- Busy time is wall time inside tasks, not CPU time. GPU execution is not
  timed.
- macOS rasters in the GPU process, so the raster group reads zero there.
- Linux's software rasterizer is not measured; CI's runner has no probe
  slot.
- The scroll is `window.scrollTo` each frame, so every frame commits from
  the main thread. A user's scroll runs on the compositor and may skip that
  commit, so the frame cost likely reads higher than a user pays
  (unverified).
- The first-frame latency stops at the second animation-frame callback
  after the mount, before that frame's paint and raster. Busy time in the
  500 ms after the mount is recorded but not reported: at 50 Surfaces its
  paired differences ranged from −130 to +126 ms over two runs.
- The 95th-percentile frame interval only shows dropped frames. At 60 Hz
  with about 5 ms of work per frame, m2 has room a slower machine lacks.
- Memory does not resolve the layer. The first block of each pair reads
  lower whichever arm runs there: at 50 Surfaces, tile memory differs by
  −37.5 MiB in every pair that runs the layer first and +30 to +37.5 MiB in
  every pair that runs it second. The position-adjusted difference cancels that
  and reads 0 MiB of tiles, and GPU-process memory moves by up to 90 MiB
  between pairs. Layer area is area, not memory: tile rounding can make
  memory larger, and tiles freed on the page layer beneath the cards can
  make it smaller.

## Measured on m2, 2026-12-05

Chrome 159.0.8154.33, `--force-device-scale-factor=2`, 1280 × 800 window,
6 pairs per count, `STRICT_CAPABILITY=1`, two runs at 06d22128, a commit later rebased as 7064bcd5. Each value
is the median of the paired differences (layer minus no layer), with the
number of pairs where the layer arm was higher. Each cell gives run 1, then
run 2.

| Surfaces | Layers | Layer area, device px | Compositor ms per scrolled frame | Main thread ms per scrolled frame | First-frame latency, ms |
|---|---|---|---|---|---|
| 1 | +1 | +141,600 | −0.02 (2 of 6), −0.05 (1 of 6) | −0.01 (1 of 6), −0.09 (1 of 6) | −0.5 (3 of 6), +3.8 (4 of 6) |
| 10 | +10 | +1,416,000 | +0.15 (6 of 6), +0.05 (6 of 6) | +0.10 (5 of 6), +0.03 (4 of 6) | +1.4 (3 of 6), −1.1 (2 of 6) |
| 50 | +50 | +7,080,000 | +0.36 (6 of 6), +0.39 (6 of 6) | +0.12 (6 of 6), +0.16 (6 of 6) | +2.5 (4 of 6), +4.5 (6 of 6) |

The compositor thread pays about 7 µs per Surface on each scrolled frame.
A third run with the same library and measurement code, at cb655b5f (rebased
as cc7659d2), matched
it (+0.37 ms at 50, 6 of 6). The main thread's cost at 50 differs between
page loads more than within one: −0.05, +0.12 and +0.16 ms in the three
runs, so no main-thread cost is established. The first-frame latency at 50 Surfaces
differed by +2.5 and +4.5 ms in these runs and −1.4 ms in the third, out of
about 90 ms, so no first-frame cost is established. The GPU
process's busy time moved by up to 2 ms per frame between pairs, in both
directions, which hides any cost there, so total thread time is not
reported. The 95th-percentile frame interval stayed at 16.7–16.8 ms in both
arms at every count.

Without the slot layer, each Surface already has one layer that draws: its
capture root, a fixed-position drawable child of the canvas, at the card's
size (CDP compositing reasons, 50 Surfaces). The slot layer is a second
layer of the same area.
