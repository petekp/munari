# gpu-scroll-sync

Gate: the `/gpu` scroll window and Surface residency (decisions.md #86).
`STRICT_CAPABILITY=1 npm run gate:gpu-scroll-sync`.

It scrolls a grid of 24 Surfaces, 176 px apart, with 22 wheel steps of 110 px
in a 1280 × 800 viewport. Each row has a page stripe beside the Surface's
stripe, and the gate compares the two in recorded images. It runs three
layouts:

- `window`: the page scrolls. The canvas must stay within 3 px of the page,
  stay at most 680 px taller than the viewport, and move with `translate3d`.
- `nested`: the grid scrolls inside an `overflow: auto` element. The canvas
  must stay within 3 px of the page.
- `fixed`: a `position: fixed` canvas, the deliberate fault. It must lag by at
  least 6 px, and by more than 4 px beyond the `window` layout.

It runs the same three layouts again with each card left on the page and drawn
by an exclusive `ElementSurface` (decisions.md #124, #125): `element-window`,
`element-nested` and `element-fixed`. The scene draws a copy of each card,
and the hold hides the card while the copy draws. In `element-fixed` a served
patch lets the fixed canvas draw copies that its placement check would refuse,
so the copies must trail the page by the same margins as `fixed`.

In `window` and `nested`, every recorded image must show a matching GPU
stripe for each visible native reference stripe. At least three native stripes
must be readable in each image. A stripe is readable when it covers at least
ten image rows inside the 24 CSS px edge margins. Both sides are sampled an
extra 3 CSS px past those margins so an in-tolerance shift does not hide a
stripe that clips the margin. The fixed fault still measures pairs that can be
matched as its stripes drift past the margins.

It then counts the frames a 200 px scroll in 8 steps draws on three Surfaces
that stay resident (`?effects=`). Surfaces with a custom material and an
`onFrame` that read nothing of the canvas's position must draw no more frames
than plain Surfaces. An `onFrame` that reads `ctx.viewport.top`, and a
material marked as reading the key light position, must each draw at least
one more frame per step.

In `window`, `nested`, `element-window` and `element-nested`, between 4
and 23 Surfaces must be resident at load, no frame may show bare page HTML, and
a 240 px scroll reversal must free or rebuild no Surface.

Residency watches the held node with IntersectionObserver, so a hold must not
change the box that IntersectionObserver sees. A hold that clipped the node
with `clip-path: inset(50%)` made `window` rebuild a Surface on reversal in 3
of 3 runs (m2, Chrome 159, 2026-12-13).

Before the nested-scroller fix, the `nested` layout showed 56 frames of bare
page HTML and 6 residency changes on reversal (m2, Chrome 159, 2026-11-30). The gate
does not test other row sizes, faster scrolling, or browsers without
IntersectionObserver `scrollMargin`. It runs on Chrome only.

## Recording

The gate must see every page frame of the scroll, or it cannot claim the worst
lag. Each recorded image carries a clock strip that names the page frame it
shows. A recording that skips a page frame is retried on a fresh page, up to 3
attempts per layout. The platform picks the recorder, and the gate prints which
one it used and why.

- On Linux it records with Chrome's BeginFrame control in chrome-headless-shell.
  The page draws a frame only when the gate sends a BeginFrame, and each
  BeginFrame returns the screenshot of that frame. The gate sends three
  BeginFrames per wheel step. Set `CHROME_HEADLESS_SHELL` to the shell's
  executable; without it the gate fails. In CI, a `gpu-gates` step installs
  the shell for the runner's Chrome version.
- On macOS it records with the screencast, because Chrome 159 refuses BeginFrame
  control there.

The two differ because the screencast misses frames on the hosted Linux runner.
Chrome renders there in software at about 10 page frames a second, and the
screencast skipped a page frame in 6 of 143 nested recordings (2026-12-01).
Recording at device scale factor 1 did not stop the skips. With BeginFrame,
chrome-headless-shell 158 returned all 8,056 screenshots of 106 recordings on the
hosted runner (2026-12-01). A BeginFrame that returned no screenshot would leave
a gap, and the span check would refuse the recording.

Both recorders feed the same scorer and the same page-frame span check. The
fixed-canvas fault runs under each recorder on every run, because the pacing
decides whether a lag can be seen. With one BeginFrame per wheel step the fault
measured 0 px, and with three it measured 66 px, as it does under the
screencast. In an m2 Linux container, one BeginFrame per wheel step, sent 300 ms
after the wheel, failed the gate with "fixed lag 0px vs window 0px" (2026-12-02).

Chrome acknowledges a wheel step only after a later BeginFrame. The gate sends
the step's BeginFrames before it awaits the wheel, or the wheel waits out the
protocol timeout.
