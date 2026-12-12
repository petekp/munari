# Surface meshes on `/gpu`

Rules for the plane a `/gpu` Surface draws. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="109"></a>

## #109 — A `/gpu` Surface's segments can place their cuts

`<Surface segments>` takes, for each axis, a whole count or a list of cuts. A count `n` means the cuts `k/n`, so it builds the same plane as the list `[1/n, …, (n−1)/n]`. A list holds fractions strictly rising between 0 and 1, measured from the left edge for columns and the top edge for rows. A capture pad or bleed outside the box is cut into equal cells no wider than the box cell beside it. A Surface compares segments by value, so a new array with the same cuts does not rebuild its plane.

A deform law is exact only at vertices, and the GPU fills each triangle affinely between them. A law that bends hard in one band, such as a tear's roll, needs dense cuts there and few elsewhere. A uniform count dense enough for the band multiplies the vertices across the whole sheet. tear-planner places its row cuts from its fold law (`tearSheetMeshSegments`), which keeps its largest mesh gap under 1/8 px. A uniform count with the same number of rows leaves a 1.25 px gap.

The cut list is checked, and the plane laid out, in the engine the Surface loads with WebGPU, so a page that never starts it pays nothing for them. A bad list throws when the plane is built, not in render.

A Surface builds a new plane when its size, segments or pad change, and after a lost renderer. The new plane starts with the last `deform` placement and each extra attribute the scene set, so a scene that sets its shape only when its state changes keeps drawing it. An attribute set for another vertex count keeps its width and reads zero until the scene sets it again.

`surfacePlane.test.ts` checks that a count and its cut list build the same plane, that vertices land on the cuts, the pad cells, and the rejected lists. `SurfaceDeform.test.tsx` rebuilds for a new size, new segments and a lost renderer, and fails without each replay. `apps/lab/src/lib/deformMeshes.test.ts` fails when tear-planner's cuts are mirrored, placed with no margin, or replaced by a uniform count of the same size.
