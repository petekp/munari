# page-layer-cost

Local probe, not a CI gate. It measures what the layer on each Surface page
slot costs ([decision #89](../../docs/decisions/handoff.md#89)): thread time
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
- Memory is the area of the layers that draw content (CDP LayerTree, device
  px), and a memory-infra dump: the renderer's `cc/tile_memory` and the GPU
  process's `gpu` total.

## What it leaves out

- One machine. Headless Chrome draws to no display, and the scroll is
  driven from the main thread.
- The cards never enter the scene, so capture and scene rendering are
  absent from both arms.
- Busy time is wall time inside tasks, not CPU time. GPU execution is not
  timed.
- macOS rasters in the GPU process, so the raster group reads zero there.
- Linux's software rasterizer is not measured; CI's runner has no probe
  slot.
- Tile memory is too noisy to resolve the layer: at 50 Surfaces its paired
  differences ranged from −37.5 to +37.5 MiB, median 0. The layer area
  bounds the layer's tiles instead.

## Measured on m2, 2026-12-05

Chrome 159.0.8154.33, `--force-device-scale-factor=2`, 1280 × 800 window,
6 pairs per count, `STRICT_CAPABILITY=1`, at cb655b5f. Each value is the
median of the paired differences (layer minus no layer), with the range over
pairs and the number of pairs where the layer arm was higher.

| Surfaces | Layers | Layer area, device px | Compositor ms per scrolled frame | All threads ms per scrolled frame | p95 frame interval, layer vs none |
|---|---|---|---|---|---|
| 1 | +1 | +141,600 | −0.01 (−0.05 to +0.03, 2 of 6) | +0.04 (−0.63 to +0.77, 3 of 6) | 16.8 vs 16.7 ms |
| 10 | +10 | +1,416,000 | +0.07 (−0.06 to +0.13, 5 of 6) | −0.03 (−1.08 to +0.16, 3 of 6) | 16.7 vs 16.7 ms |
| 50 | +50 | +7,080,000 | +0.37 (+0.31 to +0.38, 6 of 6) | −0.11 (−1.27 to +0.67, 3 of 6) | 16.8 vs 16.7 ms |

The compositor thread's cost is the one difference that held. An earlier run
of the same layer, at 45067d0c, measured +0.39 ms (6 of 6) at 50 Surfaces
and +0.05 ms (5 of 6) at 10. That run also had the main thread +0.20 ms at
50 (6 of 6), but this run measured −0.05 ms (1 of 6), so the main-thread
cost is unresolved. The GPU process's busy time moved by up to 1.5 ms per
frame between pairs, in both directions, which hides any cost there.

At 4 bytes per pixel, the layer area is 0.54 MiB per 236 × 150 px card and
27 MiB for 50. The first frame after mounting showed no difference above the
noise: latency +0.8, +4.4 and −1.4 ms at 1, 10 and 50, with each count's
range spanning zero.

Without the slot layer, each Surface already has one layer that draws: its
capture root, a fixed-position drawable child of the canvas, at the card's
size (CDP compositing reasons, 50 Surfaces). The slot layer is a second
layer of the same area.
