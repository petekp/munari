# Decisions: Surface chrome

Rules for the chrome a Surface root carries: radii, outlines and box-shadows, and which renderer draws them. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="90"></a>

## #90 — A Surface root paints only inside its border box where no material draws the pad

A capture holds only the border box ([platform #9](../platform/capture.md#item-9)), plus a pad where a material draws one (#97). Where none does, keep the root's outline and outer box-shadow inside its border box. Ink outside it shows on the page and not in the scene, so every handoff shows the change: a 1 px outline failed `gate:handoff-fidelity` until it was inset.

These draw no pad:

- `useElementCapture`;
- a Surface.Mesh that is opaque, cuts its corners, moves its vertices, or has authored geometry or a slab;
- a `/gpu` Surface whose material binds a video or shares no vertex stage, or whose rounded root has an element above it that paints inside the box.

Where a `/gpu` plane draws the box, its `pageShadow()` draws the root's outer box-shadow from the computed layers. Nothing draws the outline.

In development `warnOutlineOutside` warns once per element when an element that fills the root paints an outline outside its box on a path without a pad. An outer box-shadow gets no warning, because `/gpu` can draw it. `tests/conformance/chrome/surfaceChrome.test.ts` checks the warning.

This rule ends when every path draws outer chrome.

<a id="118"></a>

## #118 — A corner the capture carries is drawn with the capture's own coverage

`measureSurfaceChrome` reports `cornersCarried` when no element above the rounded one paints inside the box. If the root also paints no ink outside its box (`outset` 0), the capture's alpha outside the arc is the page's own antialiasing, so the mask takes the larger of the analytic mask and that alpha. The analytic mask alone covers an arc pixel 0.80 where Chrome covers about 0.845, which drew a 1 px dark border up to 16 levels too light.

An outer shadow or outline also fills the corner outside the arc, and its alpha there is not the card's. A mask that counted it made a finish light the shadow as part of its body, up to 50 levels from the page. A card that draws no pad kept a dark patch up to 76 levels deep in each corner (m5, Chrome 159, device scale 2, 2026-12-31). So with ink outside the box the analytic mask cuts alone, and the pad mesh draws the rest of the capture, edge pixels included, as the page does (#97). Where nothing draws the pad, the ink is cut off at the arc. `alphaCoversCard` (`lib/cornerCoverage.ts`) decides this for both entries. A flat plane that draws the pad itself shows the whole capture, so it cuts nothing.

Where nothing draws the pad, an arc pixel then takes the analytic coverage and keeps the ink mixed into it: up to 33 levels darker than a card with no shadow, on pixels the arc crosses. `outset` also counts an outside list marker and the reach of a running animation, so those cards take the analytic mask too.

Two alternatives were rejected. Reading the capture's alpha only within a pixel of the arc leaves a dark fringe there. A cap on that alpha needs a constant that no measurement gives.

This holds for the default material on both entries, finishes, `useSurfaceNodes().radiusMask()` and `surfaceCornerMask` in compiled materials. It does not hold where the radius is authored, or on `/gpu` where a second draw lays the pad under a custom material or a finish: those cut the box at the radii (#97). Where an element above the rounded one paints inside the box, the capture is opaque outside the arc and the analytic mask cuts there.

`gate:handoff-fidelity` checks this with its `rounded-dark` row and the `corner-shade` fault. The row uses a dark border, because a light one hid the error. `probe:finish-corners` checks the ink outside the arc on `SurfaceCanvas`, with a shadowed card under a finish and one on its own geometry; its faults are `finish-lights-shadow` and `geometry-keeps-shadow`.
