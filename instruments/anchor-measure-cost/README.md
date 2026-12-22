# anchor-measure-cost

What the anchor measurement costs each paint when it reads the DOM
(decisions.md #136), timed inside the served `domTextureSource.ts` in Knobs,
Genie, Controls, Plume, Review notes and Tear-off planner on both capture
engines while the viewport sweeps. Run `npm run probe:anchor-measure-cost`;
`ANCHOR_COST_SCENES`, `ENGINES` and `SWEEPS` narrow it. The page is
cross-origin isolated, so `performance.now` reads to 5 µs. It prints, per
scene and engine, the mean, 95% interval, p99 and maximum in µs for paints
with and without anchors, and asserts nothing. On m2 (2026-12-18, Chrome 159)
paints with anchors cost a mean 30 to 120 µs and at most 460 µs, and paints
without 3 to 5 µs. It leaves out subtrees larger than 180 elements, deeper
ancestor chains and reads under a pose the measurement refuses.
