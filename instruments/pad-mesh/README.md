# pad-mesh

`npm run probe:pad-mesh` measures what the pad mesh costs a Surface whose
custom material or finish draws beside a padded capture, and checks that the
pair draws the pad as the page shows it (decisions.md #97).

## Method

One page per block serves [fixture.tsx](fixture.tsx): a 300 by 200 px card
Surface wearing a custom material, a finish or the default material. In the
ink arm the card paints a 2 px outline and an outer box-shadow, so its capture
is padded and the pad mesh draws. In the plain arm it paints neither. Arms alternate order across pairs.
One page load per material runs first and is discarded, so Vite's dependency
optimization does not reload a measured page. `PM_MATERIALS` picks the
materials (default `custom,finish,default`). `PM_SHIFT` moves the card by a
fraction of a CSS px, to test placement off the pixel grid. After the priced
pairs, one pair per material runs at `PM_OFF_GRID_SHIFT` (default 0.25 CSS px)
for the pixel checks only. A Surface drawn by one material is snapped to the
device grid whatever its shader (decisions.md #44). Off the grid, the box
takes every device pixel it covers in part, because a finish shades its edge
pixels, which the page draws half card and half pad.

Each block records:

- the first-frame latency, from the commit that asks the card into the scene
  to the presentation change to `scene`;
- the device pixels that differ from the page by more than 2 levels, inside
  the box and outside it;
- the median GPU time of 120 redraws (`trackTimestamp`) and the draw calls.

It fails when the ink arm's pad differs from the page, on the grid or off it, when a custom
material's box differs, when the ink arm does not add exactly one draw call
(none for the default material, which draws its own pad), or when the page
logs an error.

## Results

On m2 (Chrome 159, DPR 2, 2026-12-07, commit `fe33eef2`), 6 pairs native and
4 pairs snapDOM. The first pair is reported apart; the medians are of the
other pairs.

| Material, engine | First frame, ink minus plain | Pairs higher with ink | GPU per redraw, ink minus plain |
|---|---|---|---|
| custom, native | -2 ms (-12 to 34) | 2 of 5 | +0.026 ms |
| finish, native | +13 ms (-111 to 30) | 3 of 5 | +0.057 ms |
| default, native | +2 ms (-12 to 15) | 4 of 5 | +0.007 ms |
| custom, snapDOM | 0 ms (-77 to 50) | 2 of 3 | +0.026 ms |
| finish, snapDOM | +40 ms (12 to 59) | 3 of 3 | +0.059 ms |
| default, snapDOM | +1 ms (-1 to 12) | 2 of 3 | +0.007 ms |

In every ink block the pad differed from the page by at most 1 level, so no
pixel crossed the 2-level threshold. A custom material's box matched in every
block. The ink arm drew 2 calls for custom and finish and 1 for the default
material.

The first native pair was the browser's first compile of these shaders:
custom 131 ms with ink against 85 ms plain, finish 236 ms against 134 ms.

Three pairs cannot separate the snapDOM finish's +40 ms from noise. A longer
snapDOM run on the same machine, 14 warm pairs over two launches, measured
+5 ms for a finish and +3 ms for a custom material.

## Limits

- The ink arm also captures a larger store, so its differences include that
  capture and upload as well as the pad mesh.
- GPU time excludes CPU work and idle time between passes.
- A finish lights its body, so its box differs from the page in both arms.
  Only its pad is compared.
- One machine and its GPU, headless.

## Faults it was run against

Skipping the pad mesh (`pad={false}` in `SurfaceMesh.tsx`) left the custom
material's apron differing from the page on 22,606 device pixels, by up to 207
levels (this Mac, 2026-12-07).
