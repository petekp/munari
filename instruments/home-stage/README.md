# home-stage

`npm run gate:home-stage` checks how the home page frames each demo on a
phone. It loads `/?scene=home` at 390 by 844 and 360 by 780 px, with touch,
picks every demo in the catalog in turn, and waits for its frame to load.

A demo marked `phoneLayout` in the catalog lays itself out for a phone-width
window, so the stage frames it at the stage's own width. The gate keeps its
own list of such demos (Flight) and fails when the catalog flag disagrees, and every visible
element of the demo must end inside the frame. The gate reads element edges
because Flight scrolls inside a fixed board, so its document never widens
when a column overflows. Every other demo is framed 720 px wide and scaled
down, and every frame must cover the stage edge to edge. The gate also fails
on a page or console error, reported under the demo, or the home page load,
that raised it. The home page clips sideways overflow, so the gate does not
measure the page's own width. `STRICT_CAPABILITY=1`
turns a missing Chrome into a failure.

Each fault passes only when its declared failure appears at both widths and
nothing else fails:

- `HOME_STAGE_FAULT=phone-layout-scaled` scales every demo from 720 px, so
  Flight's frame is the wrong width.
- `HOME_STAGE_FAULT=phone-columns-off` keeps Flight's two desktop columns at
  phone width, so Today runs off the frame's right edge.
- `HOME_STAGE_FAULT=stage-unscaled` never scales the frame, so a 720 px demo
  draws past the stage.
- `HOME_STAGE_FAULT=stage-origin-centered` scales the frame about its center,
  so it draws off the stage's left edge.
- `HOME_STAGE_FAULT=flight-phone-flag-off` drops Flight's `phoneLayout` flag
  from the catalog.

`HOME_STAGE_SHOTS=<folder>` saves a screenshot of each demo at each width.

The gate measures layout, not pixels: a demo that fits its frame but draws
badly at phone width passes.
