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

<a id="149"></a>

## #149 — A bent card at rest draws its small cells joined

The GPU runs a finish's shader for every triangle that touches a pixel, in blocks of 2 × 2 px. Under square cells 2 device px wide, four samples per pixel shade each pixel about five times. A scene cannot lay its cuts to avoid this, because a cut runs across the whole plane (#109): a round rim that needs short cells gives them to the flat middle too.

So a card whose bend has rested for a quarter of a second gets a shorter list of triangles over the same vertices. The cells of a rectangle join when every vertex left out keeps these limits against the two triangles drawn over it:

- It lies within 1/4 device px of them, at the corner of the card that is shown largest.
- It faces within 0.5° of them.
- It lies on no crease. A crease is lit by its triangles' own directions.
- Its row runs within 2° of theirs, because a brushed finish stretches its highlight along the rows.

An edge shared by cells of different sizes is drawn through every vertex either side kept, so no crack opens there. Joining tests against half of each limit, which leaves room for how those vertices bend the triangles. Position and direction then keep their full limit. A row can turn further in the thin triangles beside such an edge: up to 4.1° on the materials page's shapes, over less than 0.1 % of any shape's area.

- A card whose bend changes draws every cell again in that same frame. One that never stops bending costs what it did. A card that slides, or turns or lifts a little, keeps its list.
- The list is made again when the card is shown more than 1.25 times larger or more stretched, or less than half as large. A card whose size keeps swinging that far makes a new list every time.
- A material that moves its vertices, or reads an attribute a scene set, always draws every cell.
- A card keeps its cells when they average over 12 device px both ways, or when joining would save less than a quarter of the triangles.
- A pointer hits the full mesh.

The work runs in idle time, or on short timers where the browser reports none. All cards share one queue, and a slice of it starts no new step after 6 ms. Its code loads with the first bent card that wears a finish.

On the lab's materials page (a 2880 × 2906 px canvas, 15 joined meshes, glass), a drawing's passes took 12.6 ms in place of 16.7 on an M2 Pro. With the light following the pointer the canvas drew 60 times a second, the display's limit, in place of 53. The joined picture differs from the full one in a few pixels, mostly on outlines. Away from them, glossy finishes stay within 10 of 255 levels and glass is identical.

Fewer `segments` in the scene were rejected: half the cuts moved the reflections of a lacquer dome visibly.

`joinedCells.test.ts` checks this.
