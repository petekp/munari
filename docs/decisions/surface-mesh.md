# Surface meshes on `/gpu`

Rules for the plane a `/gpu` Surface draws. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="109"></a>

## #109 — A `/gpu` Surface's segments can place their cuts

`<Surface segments>` takes, for each axis, a whole count or a list of cuts. A count `n` means the cuts `k/n`, so it builds the same plane as the list `[1/n, …, (n−1)/n]`. A list holds fractions strictly rising between 0 and 1, measured from the left edge for columns and the top edge for rows. A capture pad or bleed outside the box is cut into equal cells no wider than the box cell beside it. A Surface compares segments by value, so a new array with the same cuts does not rebuild its plane.

A deform law is exact only at vertices, and the GPU fills each triangle affinely between them. A law that bends hard in one band, such as a tear's roll, needs dense cuts there and few elsewhere. A uniform count dense enough for the band multiplies the vertices across the whole sheet. tear-planner places its row cuts from its fold law (`tearSheetMeshSegments`), which keeps its largest mesh gap under 1/8 px. A uniform count with the same number of rows leaves a 1.25 px gap.

The cut list is checked, and the plane laid out, in the engine the Surface loads with WebGPU, so a page that never starts it pays nothing for them. A bad list throws when the plane is built, not in render.

A Surface builds a new plane when its size, segments or pad change, and after a lost renderer. The new plane starts with the last `deform` placement and each extra attribute the scene set, so a scene that sets its shape only when its state changes keeps drawing it. An attribute set for another vertex count keeps its width and reads zero until the scene sets it again.

`surfacePlane.test.ts` checks that a count and its cut list build the same plane, that vertices land on the cuts, the pad cells, and the rejected lists. `SurfaceDeform.test.tsx` rebuilds for a new size, new segments and a lost renderer, and fails without each replay. `apps/lab/src/lib/deformMeshes.test.ts` fails when tear-planner's cuts are mirrored, placed with no margin, or replaced by a uniform count of the same size.

<a id="137"></a>

## #137 — A manifest's vertex attributes bind by location, and a draw waits for each one it reads

A Material Manifest's `attributes` may list its attributes in any order. The pipeline reads position at location 0 and uv at location 1 from the plane, then each extra location in ascending order, from the attribute a scene set as slot `location − 2` (`setExtraAttribute`). The draw binds its buffers in that same order. Until this rule, the pipeline followed the list's order while the draw bound position, uv and the extras in location order, so a hand-written manifest listing uv first read the plane's positions as its uv. `munari compile` always emitted location order, so no compiled manifest drew wrong.

A list the plane cannot feed rejects the material before anything compiles, and the Surface reports `material-unavailable`: two attributes at one location, a location that is not a whole number from 0, or location 0 or 1 declared in another format or stride than the plane's position (`float32x3`, stride 12) and uv (`float32x2`, stride 8). The layout is worked out once per `attributes` array, not per frame.

A draw whose material reads an extra location the scene has not set encodes nothing, and neither does the silhouette shadow's mask of that material. The same holds while the attribute's length is other than one stride per vertex of the plane. An indexed draw does not validate a vertex buffer's length, so a shorter buffer draws its last vertices from out-of-bounds reads: with `short-attribute-draws`, the short-attributes cell drew and the device reported no error (m2, 2026-12-20). A longer one reads each vertex's values from the wrong offset. Each extra buffer is sized to the data last set, so its size is that data's length. Before this rule the draw skipped that buffer and drew anyway. As a pass's first such draw it failed validation, which voids the whole frame's command buffer: fisheyeLens mounted with no `setExtraAttribute` raised 855 validation errors and blanked every Surface on the stress page (m2, 2026-12-19). After another draw it read the buffer that draw left at that slot, sized for another plane. Such a Surface keeps its page.

Its status reports `material-attributes-missing` once its material is ready, its `onFrame` has run, and a location past uv that the material reads still has no attribute, or one of another length. One code covers both, since the author's fix for each is the same `setExtraAttribute` call. The refusal ranks after `material-unavailable` and ends the lift, so the Surface claims no more frames and a Surface it overlaps lands at once. A standing-in earlier material is not checked, since it is not the Surface's material. `onFrame` runs only while the Surface lifts, and it is the only place a scene sets an attribute. So the refusal clears when the Surface gets another material, or when it is asked out of the scene; its next lift checks again.

`webgpuDraws.test.ts` fails when a draw binds a slot its material does not declare, when it draws with a declared slot unset, or when a manifest listed out of location order feeds a location from another location's buffer. `manifestVertexLayout.test.ts` fails when a malformed list compiles. `webgpuDraws.test.ts` also fails when a draw goes ahead with a short attribute or one with wider items. `surfaceUnsetAttributes.test.tsx` fails when a Surface with an unset or short attribute keeps lifting or reports no refusal. The stress page's withheld-attributes cell, with `gate:fault -- stress-page unset-attribute-draws`, fails when such a draw goes ahead or the Surface does not refuse. Its short-attribute cell, with `gate:fault -- stress-page short-attribute-draws`, fails the same way for an attribute one vertex short.
