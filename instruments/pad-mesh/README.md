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

RESULTS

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
