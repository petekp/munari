# Decisions: Surface meshes on `/gpu`

Rules for the plane a `/gpu` Surface draws. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="109"></a>

## #109 — A `/gpu` Surface's segments can place their cuts

`<Surface segments>` takes, for each axis, a whole count or a list of cuts. A count `n` means the cuts `k/n`. A list holds fractions strictly rising between 0 and 1, from the left edge for columns and the top edge for rows. Segments compare by value, so a new array with the same cuts does not rebuild the plane. A bad list throws when the plane is built, not in render.

A deform law is exact only at vertices. A law that bends hard in one band, such as a tear's roll, needs dense cuts there. A uniform count dense enough for the band wastes vertices across the rest of the sheet.

The capture pad or bleed around the box is cut into equal cells no wider than the box cell beside it.

A Surface builds a new plane when its size, segments or pad change, and after a lost renderer. The new plane starts with the last `deform` placement and each extra attribute the scene set, so a scene that sets its shape only when its state changes keeps drawing it. An attribute set for another vertex count reads zero until the scene sets it again.

`surfacePlane.test.ts` and `SurfaceDeform.test.tsx` check this, and `apps/lab/src/lib/deformMeshes.test.ts` checks tear-planner's cuts.

<a id="137"></a>

## #137 — A manifest's vertex attributes bind by location, and a draw waits for each one it reads

A Material Manifest may list its `attributes` in any order. Location 0 is the plane's position (`float32x3`, stride 12) and location 1 its uv (`float32x2`, stride 8). Each further location is slot `location − 2` of `setExtraAttribute`, unless its `source` is `plane`. Munari fills a `plane` attribute itself, with the plane's smooth normal and how smooth it is there (`float32x4`, stride 16). A list the plane cannot feed, with a repeated or invalid location or another format at 0 or 1, rejects the material before it compiles, and the Surface reports `material-unavailable`.

A draw encodes nothing while an extra attribute its material reads is unset, or holds other than one stride per vertex. The same holds for the material's silhouette shadow. Two platform facts make this necessary:

- One draw with a missing buffer fails validation and voids the whole frame's command buffer, which blanked every Surface on the page.
- An indexed draw does not validate a buffer's length, so a short one reads out of bounds with no error.

Such a Surface keeps its page and reports `material-attributes-missing` once its material is ready and its `onFrame` has run. The refusal ends the lift, so a Surface it overlaps can land. It clears when the Surface gets another material or is asked out of the scene, because `onFrame`, the only place a scene sets an attribute, runs only while the Surface is in the scene.

`webgpuDraws.test.ts`, `manifestVertexLayout.test.ts` and `surfaceUnsetAttributes.test.tsx` check this, and so do two cells of `gate:stress-page` with the faults `unset-attribute-draws` and `short-attribute-draws`.
