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
fraction of a CSS px, to test placement off the pixel grid.

Each block records:

- the first-frame latency, from the commit that asks the card into the scene
  to the presentation change to `scene`;
- the device pixels that differ from the page by more than 2 levels, inside
  the box and outside it;
- the median GPU time of 120 redraws (`trackTimestamp`) and the draw calls.

It fails when the ink arm's pad differs from the page, when a custom
material's box differs, when the ink arm does not add exactly one draw call
(none for the default material, which draws its own pad), or when the page
logs an error.

## Results

On m2 (Chrome 159, DPR 2, 2026-12-07, commit `0b76e7b7`), 6 pairs native and
4 pairs snapDOM. The first pair is reported apart; the medians are of the
other pairs.

| Material, engine | First frame, ink minus plain | Pairs higher with ink | GPU per redraw, ink minus plain |
|---|---|---|---|
| custom, native | +45 ms (31 to 47) | 5 of 5 | +0.026 ms |
| finish, native | +21 ms (1 to 42) | 5 of 5 | +0.055 ms |
| default, native | -4 ms (-28 to 12) | 2 of 5 | +0.008 ms |
| custom, snapDOM | +31 ms (29 to 46) | 3 of 3 | +0.026 ms |
| finish, snapDOM | +11 ms (-20 to 27) | 2 of 3 | +0.058 ms |
| default, snapDOM | -19 ms (-27 to -6) | 0 of 3 | +0.008 ms |

In every ink block the pad differed from the page by at most 1 level, so no
pixel crossed the 2-level threshold. A custom material's box matched in every
block. The ink arm drew 2 calls for custom and finish and 1 for the default
material.

The first native pair was the browser's first compile of these shaders:
custom 605 ms with ink against 70 ms plain, finish 711 ms against 163 ms. The
ink block ran first, so it also paid the content's first compile, and the
difference overstates the pad's share. The snapDOM run, a later launch on the
same machine, measured 112 ms against 73 ms for its first custom pair.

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
