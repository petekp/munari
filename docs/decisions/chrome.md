# Decisions: Surface chrome

Rules for the chrome a Surface root carries outside its content: radii, outlines and box-shadows, and which renderer draws them. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="90"></a>

## #90 — A Surface root paints only inside its border box where no material draws the pad

A drawn root's outline and outer box-shadow must stay inside its border box wherever no material draws the capture's pad (#97): on `/gpu` and `useElementCapture`, on an opaque or corner-cutting Surface.Mesh, on a material that moves its vertices, and on a slab or authored geometry. Without the pad a capture holds only the box ([platform #9](../platform/capture.md#item-9)), and no material draws outside it. `/gpu` draws one only as the cast shadow its `shadow` prop asks for (`gpu/surfaceShadow.ts`). Ink outside the box shows on the page and not in the scene, so every handoff shows it. The candidates figure's 1px outline failed the dissolve landing in `gate:handoff-fidelity` until it was inset. Refraction's 1px outline did the same. Insetting it took every DPR 2 return landing from 5,472 differing pixels to 0, and two DPR 1 landings from 473 and 1,368 to 0, in three strict runs (2026-12-05). Removing the inset brought back exactly those numbers.

`measureSurfaceChrome` warns once per root in development when the root's computed outline paints outside its box, that is, when outline width plus offset is above 0. Both renderers measure through it, so the check covers Surface.Mesh and `/gpu` alike. It sits behind the literal `process.env.NODE_ENV !== 'production'`, which a production bundle replaces and drops. Under Node 24, `gate:payload` measured no entry growing (2026-12-05). `tests/conformance/chrome/surfaceChrome.test.ts` checks that an outset outline warns once and an inset one does not. An outer box-shadow gets no warning, because `/gpu` draws it when `shadow` is set and the measurement cannot tell which renderer will draw the root. For the same reason the warning also fires on a Surface.Mesh that draws the pad.

This rule is interim. It ends when every path draws outer chrome, as [the outer chrome proposal](../outer-chrome-proposal.md) plans.

<a id="97"></a>

## #97 — A capture pads for the root's outer chrome only where a presenter draws the pad

The capture store grows by whole texels on each side for ink the root paints outside its border box: its outline and outer box-shadows, which `measureSurfaceChrome` reports as `outset`. It grows only while a presenter of its part draws the pad. Each Surface.Mesh declaration states in a layout effect whether its material draws the pad (`surfacePadDraw.ts`). The source runtime asks when it is created, before the engine's first capture. It asks again when the measured chrome changes, and when a declaration or the part id changes. Then it sets the pad (`DomTextureSource.setPad`). The parked host grows by the pad, and its margin and transform origin keep the box where an unpadded host would stand (`parking.ts`). So where no presenter draws the pad, the page shows the parked host clipped at the box while it waits on a handoff, as the scene will draw it. The texture selects the box inside the store through its uv rect, so uv 0..1 is the box for every material.

The default material draws the pad when it blends (`alpha="source"`, the default) on a flat plane and cuts no corners: the plane grows by the store over the box. It cuts corners when the radius is authored, or when the rounding belongs to a child rather than the root, and then it draws the box alone. A corner cut inside the box beside the pad's ink would notch an outer shadow at each corner. Every other material still reads the measured radii.

A custom material and a finish draw the pad under the same conditions, through a second mesh in the material slot (`surfacePadMesh.tsx`). Its plane spans the store and adds what the content left of the padded raster P. The content draws C, P masked to the rounded box, so the pad mesh draws alpha (Pa − Ca) / (1 − Ca) and color P − C(1 − alpha). That over C over any background equals P over it. Against the page it differed by at most 1 level outside the box, native and snapDOM, at DPR 1 and 2 (this Mac, 2026-12-07). A finish lights its body, so its corner band differs from the page by that lighting. The two meshes rasterize their shared edge separately, so under motion a translucent apron can seam there, where the default material's one plane cannot. A material that moves its vertices (`positionNode`) hides the pad mesh, because its content leaves the pad mesh's plane. Its store still holds the pad.

The pad mesh's code loads with `import()` the first time a presenter needs it. It holds the presenter's first draw until its pipeline compiles, so the box and its pad show in the same frame. FIRST_FRAME_NUMBERS

A slab, authored geometry, an opaque Surface, `useElementCapture` and `/gpu` draw the box, and #90 applies to them. Their stores hold the box alone. A 300 by 200 px card with a 48 px outset stores 600 by 400 texels at DPR 2 under them, where the padded store is 792 by 592 (m2, 2026-12-07).

A Surface.Mesh declared beside its Surface.HTML declares before the engine's first capture, so that capture is cut for its draw. One declared inside Surface.Scene, or in a separate scene tree, mounts with the canvas about 400 ms later. Its source's first capture holds the box alone, and the pad's re-cut costs one more capture: two snapDOM rasters or one native paint. The first scene frame did not move: its medians stayed within 25 ms of the always-padded store's, in four interleaved runs per arm (m2, 2026-12-07).

A store re-cut carries the old raster's box onto the new box, and so does a raster that finishes after its store moved (`rasterDraw.ts`). A presenter treats a paint as ready only once it fills the store as cut now (`paintFillsStore`). A snapDOM raster begun before a pad change is dropped, because it would hold the old layout in the new store (`rasterizedSource.ts`). The pad's re-cut asks for the raster that replaces it.

The faint outer edge of a shadow still differs from the page by one shade (Δ1), on a ring of 4,824 px at DPR 1 and 19,059 px at DPR 2, on both engines. That matches the precision of 8-bit premultiplied storage for low-alpha pixels. `gate:handoff-fidelity` has no case with outer chrome yet, so it neither accepts nor rejects that ring.
