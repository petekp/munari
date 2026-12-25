# Decisions: removing a Surface from its canvas

What the page and the canvas show when a lifted Surface leaves its canvas: its element goes, its mesh unmounts, its presenters leave, or its canvas unmounts. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file. [When a SurfaceCanvas draws](canvas-frames.md) says when a canvas renders otherwise.

<a id="126"></a>

## #126 — Removing a Surface redraws the canvas before the next paint

A Surface that unmounts changes the page in the React commit. If the canvas waited for its next animation frame, one paint could show the card beside the restored page, or a card for content the page had removed. So the canvas draws again in a microtask, before that paint, when its last frame showed the Surface or something that sampled it. Several removals in one task share one draw. A landing needs none, because its own frame already dropped the Surface.

This draw may queue one frame of GPU work past the limit of #116, because it follows a frame's draw and a slow GPU usually still has two queued. Holding it to the limit left the stale frame in place. With three frames queued, it waits for the next frame.

An `ElementSurface` pointed at another element, or at none, starts a new Surface and takes the same path.

### On three.js

`Surface.Mesh` and `FrameSurface` do the same when their mesh leaves the scene or loses its texture. The draw renders the scene once and runs no frame callbacks, so no clock or animation advances. Running a whole R3F frame with `advance` was rejected, because it used up an `invalidate()` from inside the frame and could stop a demand canvas mid-animation.

A canvas with `frameloop="never"` or `"manual"`, a stopped root, and a root whose frame callbacks render it themselves draw when they are next stepped.

### When presenters leave but the Surface stays

The Surface returns to the page when one of its parts has no registered presenter left. The store checks this in a microtask, then asks for a new lift, which the next presenter completes. A presenter that registers again in the same synchronous code keeps the hold. One that registers in a later microtask is too late, because the draw before the paint may run the check first. `Surface.Mesh` registers in layout effects, so its release happens in the commit.

The draw before the paint runs any waiting check first (`paintSettle.ts`), or it would draw a surviving part in color beside the restored page. When a Surface returns to the page outside a frame, each of its meshes that last drew in color is drawn once more before the paint. A mesh pointed at another Surface writes no color until a frame has placed it there.

### When the canvas leaves

Unmounting a `SurfaceCanvas` gives back the page of each lifted Surface before any paint, through the leaving meshes or the cleared renderer. The host's own release runs in a passive effect, which can be too late, so nothing waits for it.

A `/gpu` Surface whose `canvasId` changes takes its content back onto the page before it disposes its capture source, because disposal removes the content with the capture root. A `drawInScene={false}` Surface whose last sampler leaves returns to the page too (#95).

### What needs no draw

`visible={false}` on a lifted Surface's mesh keeps the page held, so neither side shows the content. A capture transition never hides the page. The end of a work claim changes only how often the canvas draws (#127).

A `SurfaceReveal` whose last member leaves in the same commit as a lifted Surface can stay masked for that paint and open on the next draw.

`gate:gpu` and `probe:lift-cover` make each change after a frame's draw and require a draw before the next paint. They count draws, not composited pixels.
