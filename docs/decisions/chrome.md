# Decisions: Surface chrome

Rules for the chrome a Surface root carries outside its content: radii, outlines and box-shadows, and which renderer draws them. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="90"></a>

## #90 — A Surface root paints only inside its border box

A drawn root's outline and outer box-shadow must stay inside its border box. A capture holds only that box ([platform #9](../platform/capture.md#item-9)), and no material draws outside it. Surface.Mesh draws no outer box-shadow. `/gpu` draws one only as the cast shadow its `shadow` prop asks for (`gpu/surfaceShadow.ts`). Ink outside the box shows on the page and not in the scene, so every handoff shows it. The candidates figure's 1px outline failed the dissolve landing in `gate:handoff-fidelity` until it was inset. Refraction's 1px outline did the same. Insetting it took every DPR 2 return landing from 5,472 differing pixels to 0, and two DPR 1 landings from 473 and 1,368 to 0, in three strict runs (2026-12-05). Removing the inset brought back exactly those numbers.

`measureSurfaceChrome` warns once per root in development when the root's computed outline paints outside its box, that is, when outline width plus offset is above 0. Both renderers measure through it, so the check covers Surface.Mesh and `/gpu` alike. It sits behind the literal `process.env.NODE_ENV !== 'production'`, which a production bundle replaces and drops. Under Node 24, `gate:payload` measured no entry growing (2026-12-05). `tests/conformance/chrome/surfaceChrome.test.ts` checks that an outset outline warns once and an inset one does not. An outer box-shadow gets no warning, because `/gpu` draws it when `shadow` is set and the measurement cannot tell which renderer will draw the root.

This rule is interim. It ends when the library draws outer chrome, as [the outer chrome proposal](../outer-chrome-proposal.md) plans.
