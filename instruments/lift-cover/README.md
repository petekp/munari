# lift-cover

Run `npm run probe:lift-cover` to count, on every submission of the /gpu entry,
the Surfaces whose page copy another Surface's color-written card covers while
the hidden one is stacked above it. `coverCases.ts` names the three cases: a
card lands while the one above still lifts, a card that already landed covers
one lifting above it, and a card covers one held on the page. `MODE=survey`
loads each /gpu lab scene, clicks its tabs, hovers and clicks its Surfaces and
scrolls, then reports how many loads show each case; it asserts only that
submissions were recorded. `MODE=fixture` switches gpu-studio to its materials
tab with the page-first entry, where Glass Refract sits over Backdrop Signal.
Without a fault, and under the `late-glass` stress that makes the glass land
last, no case may show (decisions.md #111). Each deliberate fault must show its
case on that pair in every switch, and no case it does not declare. The
`failed-glass` stress rejects the glass's material, and the card below must
land without waiting. The `stalled-glass` stress lifts the glass for 8 s, and
the card below must wait its own 2 s bound, however long the glass has lifted.
`slow-stalled-glass` does the same at about 4 frames a second, where the bound
must still be timed in ms (decisions.md #114). `faults.mjs` and
`rootFaults.mjs` list every stress and fault. Both modes print the landing law's time per submission and
how long each Surface it withheld waited. Coverage is the card quad's bounding
box; shadows, pads, aprons and deformed meshes are not counted. A Surface that
submitted nothing is ranked where its card would sort at rest, and a tie is
reported as unranked. `BINDING=root` records the three.js entry instead: its
survey loads the root lab scenes, and its fixture loads `root-fixture/`, two
overlapping cards on one SurfaceCanvas, with `root-late-front` and
`root-late-front-unseen` as its stress and fault. `FRONT=physical` draws that
fixture's front card with a physical transmission material, so the two cards
build different pipelines.
