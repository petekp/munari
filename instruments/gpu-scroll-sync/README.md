# gpu-scroll-sync

Gate: the `/gpu` scroll window and Surface residency (decisions.md #86).
`STRICT_CAPABILITY=1 npm run gate:gpu-scroll-sync`.

It scrolls a grid of 24 Surfaces, 176 px apart, with 22 wheel steps of 110 px
in a 1280 × 800 viewport. Each row has a page stripe beside the Surface's
stripe, and the gate compares the two in screencast frames. It runs three
layouts:

- `window`: the page scrolls. The canvas must stay within 3 px of the page,
  stay at most 680 px taller than the viewport, and move with `translate3d`.
- `nested`: the grid scrolls inside an `overflow: auto` element. The canvas
  must stay within 3 px of the page.
- `fixed`: a `position: fixed` canvas, the deliberate fault. It must lag by at
  least 6 px, and by more than 4 px beyond the `window` layout.

In `window` and `nested`, between 4 and 23 Surfaces must be resident at load,
no frame may show bare page HTML, and a 240 px scroll reversal must free or
rebuild no Surface.

Before the nested-scroller fix, the `nested` layout showed 56 frames of bare
page HTML and 6 residency changes on reversal (m2, Chrome 159, 2026-11-30). The gate
does not test other row sizes, faster scrolling, or browsers without
IntersectionObserver `scrollMargin`. It runs on Chrome only.

CI runs it in the `gpu-gates` job, where Chrome renders in software at about
10 page frames a second. There the screencast sometimes misses a page frame: 6
of 143 nested recordings and 0 of 15 window recordings skipped one
(2026-12-01). A recording that skips a page frame is retried on a fresh page,
up to 3 attempts per layout.

Recording at device scale factor 1 did not stop the skips. In one CI run of
interleaved nested recordings, DSF 1 skipped 1 of 100 and DSF 2 skipped 2 of
50 (2026-12-01). The two DSF 2 skips came 17 s apart, so they may be one
cluster. The difference is not significant (Fisher exact, two-sided p = 0.26),
so the gate still records at DSF 2.

A spike recorded this gate with Chrome's BeginFrame control (2026-12-01). It ran
chrome-headless-shell with `--enable-begin-frame-control`, sent three
BeginFrames per wheel step, and took a screenshot with each one. The page clock
advances once per BeginFrame, so a recording can skip a page frame only if a
BeginFrame returns no screenshot. On the hosted runner, headless shell 158
returned all 8,056 screenshots of 106 recordings. In the same job, 1 of 20
screencast recordings in the runner's Chrome skipped a page frame. Window and
nested measured 0 px, and the fixed-canvas fault measured 66 px. With one
BeginFrame per wheel step, the fault measured 0 px, so the pacing decides
whether the gate can see a lag. Chrome 159 refused BeginFrame control on macOS.
The gate still records with the screencast.
