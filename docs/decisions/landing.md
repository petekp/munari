# Decisions: landing order of overlapping Surfaces

Rules for which of several overlapping Surfaces takes over from its page copy first. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="111"></a>

## #111 — Overlapping Surfaces that cross together land together

The canvas sits above the page, so a page copy shows only where the canvas draws nothing. If the lower of two overlapping Surfaces draws color first, its card hides the upper one's page copy until the upper one draws. If glass lands first, it refracts a canvas that does not yet hold the Surface below it.

On each submission, `landingWithheld` in core decides which Surfaces must keep their page copy and withhold color. A Surface that could draw color waits while either holds:

- an overlapping Surface stacked above it still shows its page copy where the lower one's card would cover it;
- it reads the backdrop, and an overlapping Surface stacked below it has not landed.

Surfaces that do not block each other land on the same submission. An opaque upper Surface may land first.

The binding answers, for each pair, which one ends on top. One rank per Surface cannot say this for two Surfaces that cross in depth. The law uses each card's box projected to the canvas and cut where it reaches behind the camera, and compares only the parts inside the window, because a cover outside it hides nothing.

Candidates in one group land together or not at all, and the bound belongs to the group. While a member cannot land, every member's clock starts again. A Surface on its own keeps its clock through a submission on which it cannot draw.

### The 2 s bound

A Surface waits at most 2 s (`LANDING_WAIT_MS`), timed from its first withheld submission on which every member of its group could land. Then it lands anyway. Waiting only delays the scene's look, while landing at the bound hides content, so the bound should outlast slow lifts. These alternatives were tried and failed:

- A 500 ms bound released the lower Surface while a slow lift above it was still on its way.
- Ending the wait by how long the Surface above has been lifting hid that Surface until it landed.
- Timing the wait by summed frame steps ran it past 4 s at 4 frames a second (#114). It uses `performance.now()`.

A lift that stalls for good without a failed material looks like a slow one, so each Surface below it waits the full 2 s.

### Who takes part

A Surface takes part from its first lifting submission, before its material exists. A finish whose module is still loading draws through a stand-in that is never ready, ranked in the pass its finish will use (`finishKind.ts`).

A Surface whose material failed can never land, so it does not lift and nothing waits for it. The crossing heads for the page until a material that can draw replaces it.

A withheld Surface keeps its page hold and its ramp at 0, so its first color draw lines up with its page copy. Each lift starts a fresh wait.

### On `/gpu`

A Surface whose card lies off the canvas still takes part while its page copy shows on it. Its draw stays write-free, because a draw that shows nowhere cannot release the page.

The members that a ready reveal section waits for (#108) take part as one group, and the section opens only on a submission that lands them all. A member it does not wait for, such as one outside the window, takes part alone. A section still waiting keeps its members out of the law. After its deadline, its members take part one by one.

An exclusive Surface whose content is still preparing, such as a video with no frame yet, holds its place with its page box. It cannot land, and it ranks above every drawn Surface. These hold no place, because they will not land: a Surface with `drawInScene={false}`, one refused for good, one not asking to enter the scene, and one whose material failed.

### What it does not cover

- A Surface that already landed still hides the page copy of one lifting above it. No order of first draws fixes that.
- A shadow or a deformed mesh that reaches past the card's box is not counted.
- An overlap outside the window withholds nothing, so scrolling it into view before the upper Surface lands shows the cover.
- A video that never yields a frame makes each overlapping Surface below it wait the full 2 s on every lift.

`landing.test.ts` checks the law, and `surfaceLanding.test.tsx` and `surfaceRevealSection.test.ts` the binding. `probe:lift-cover` counts covers in a browser. `instruments/lift-cover/faults.mjs` and `rootFaults.mjs` list its stresses and faults.

<a id="122"></a>

## #122 — The three.js binding runs the landing law in its canvas draw

`SurfaceCanvas` runs #111's law, with the same bound, in the canvas's own scene draw, after the hold for unbuilt pipelines (#81). So a presenter whose pipelines are not built counts as one that cannot land (`surfaceMeshLanding.ts`). A draw of a scene that holds no presenter, such as a HUD, leaves every wait as it was. A presenter that no canvas draw reaches stops being withheld after its 2 s.

A candidate is a presenter whose Surface asked for the canvas and still shows its page copy. It can land when three draws it and that draw would write color.

Of two overlapping presenters, the later draw ends on top, by three's own order: the opaque list, then the transparent one, each by group `renderOrder`, own `renderOrder`, then depth. The exception is a later draw that tests depth the earlier one wrote. Then the one whose bounding-sphere center is nearer the camera is on top. Nearness is the distance in front of the camera, because projected depth runs the other way under a reversed depth buffer.

A material reads the backdrop when it has a `transmission` above 0, a `transmissionNode` or a `backdropNode`. The ranking reads the materials from before the hold, because the stand-in that draws nothing sits in the opaque list.

Presenters of one Surface land together, because the page copy stays until every part presents, and a part that landed alone would draw translucent pixels over its own page copy. A presenter that could not land when the pass ran draws write-free on that draw, even if its raster becomes ready before its turn.

A part whose presenter has not mounted, such as one in a suspended subtree, holds its page box as a preparing Surface does on `/gpu`.

Two cases are not covered. A presenter drawn only into a render target takes no part, so nothing is withheld under a post-processing pipeline. A Surface whose parts are drawn in two scenes of one canvas can land one part early.

`surfaceMeshLanding.test.ts` and `surfaceMotionHold.test.ts` check this, with the root fixture of `probe:lift-cover`.
