# Decisions: Surface chrome

Rules for the chrome a Surface root carries outside its content: radii, outlines and box-shadows, and which renderer draws them. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="90"></a>

## #90 — A Surface root paints only inside its border box where no material draws the pad

A drawn root's outline and outer box-shadow must stay inside its border box wherever no material draws the capture's pad (#97). That covers `useElementCapture` and an opaque or corner-cutting Surface.Mesh. It covers a `/gpu` Surface whose material binds a video or shares no vertex stage, or whose rounded root has an element above it that paints inside the box. It also covers a material that moves its vertices, a slab and authored geometry. Without the pad a capture holds only the box ([platform #9](../platform/capture.md#item-9)), and no material draws outside it. Where a `/gpu` plane draws the box, its `shadow` prop draws the root's outer box-shadow from the computed layers, and nothing draws the outline (`gpu/surfaceShadow.ts`). Ink outside the box shows on the page and not in the scene, so every handoff shows it. The candidates figure's 1px outline failed the dissolve landing in `gate:handoff-fidelity` until it was inset. Refraction's 1px outline did the same. Insetting it took every DPR 2 return landing from 5,472 differing pixels to 0, and two DPR 1 landings from 473 and 1,368 to 0, in three strict runs (2026-12-05). Removing the inset brought back exactly those numbers.

In development `warnOutlineOutside` warns once per element when an element that fills the root paints its outline outside its box, that is, when outline width plus offset is above 0. It runs only where the path draws no pad. A `/gpu` Surface checks when it sets the pad for a material, a Surface.Mesh part when its declared presenters draw none, and `useElementCapture` when it starts. Each call sits behind the literal `process.env.NODE_ENV !== 'production'`, which a production bundle replaces and drops. `tests/conformance/chrome/surfaceChrome.test.ts` checks that measuring warns about nothing, and that the warning fires once for an outset outline and not for an inset one. An outer box-shadow gets no warning, because `/gpu` draws it when `shadow` is set.

This rule is interim. It ends when every path draws outer chrome, as [the outer chrome proposal](../outer-chrome-proposal.md) plans.

<a id="118"></a>

## #118 — A corner the capture carries is drawn with the capture's own coverage

A corner the capture carries is drawn with the capture's own coverage. `measureSurfaceChrome` reports `cornersCarried` when no element above the rounded one paints inside the box. Then the capture's alpha outside the arc is the page's own antialiasing. Every mask site takes the larger of the analytic mask and that alpha: the default material on both entries, the finishes, `useSurfaceNodes().radiusMask()`, and `surfaceCornerMask` in the `munari compile` builder. The /gpu default once cut every corner with the analytic mask. On one arc pixel it covered 0.80 where Chrome covered about 0.845. A 1 px #111 border at a 6 px corner then drew up to 16 levels lighter than the page. The fixture's `rounded-dark` row on /gpu differed on 24 px at delta 15 at DPR 1 and 32 px at delta 3 at DPR 2. The home page's seam differed on 14 to 24 px at delta 16. With the capture's alpha, both differ on 0 px, on both entries, both engines and both scales, and `corner-shade` fails every `rounded-dark` handoff (m2, 2026-12-07). The `rounded` row's #d4d4d4 border at 12 px hid the error, so `rounded-dark` fits the Surface to the form, where the /gpu chrome walk reaches the form's corners.

Where an element above the rounded one paints inside the box, the capture is opaque outside the arc and the mask still cuts there. A magenta backdrop around the same form differed on the same 168 px at delta 255 at DPR 2 before and after the change.
