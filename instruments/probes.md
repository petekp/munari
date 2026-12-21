# Probe guides

What each probe and gate under `instruments/` checks, and how to run it. [The instruments README](README.md) says what a gate is and how to list the ones CI runs.

- [Public API, postcard, and text clarity](api-all-demos/README.md)
- [Glass effects](glass-effects/README.md)
- [Shared light across a composed material layout](shared-light-layout/README.md)
- [Paired capture handoff](paired-capture/README.md)
- [Handoff fidelity](handoff-fidelity/README.md)
- [Light and Postcard demos](light/README.md)
- [Detail issue regressions](surface-textures/README.md)
- [capture-origin](capture-origin/README.md)
- [capture-engines](capture-engines/README.md)
- [capture-upload-stall](capture-upload-stall/README.md)
- [capture-copy](capture-copy/run.mjs). Run `npm run probe:capture-copy` to compare each warm capture canvas with the page pixels of the same box, which separates a capture difference from one the scene adds.
- [element-capture](element-capture/README.md). Run `npm run probe:element-capture` to compare the copy `useElementCapture` draws of hostile page elements with the page pixels, on both capture engines at DPR 1 and 2, check the refusal codes, catch five deliberate faults, and time each copy's build and the longest frame it holds.
- [finish-corners](finish-corners/run.mjs). Run `npm run probe:finish-corners` to check that each finish body blends its rounded corners in the page's sRGB encoding: every channel of an arc pixel must give the same coverage.
- [shadow-mask](shadow-mask/run.mjs). Run `npm run probe:shadow-mask` to check that the silhouette shadow's mask pass covers a rounded corner within 20 levels of coverage supersampled 16x16, at device scale 1 and 2. It does not read the blurred shadow.
- [selection-copy](selection-copy/run.mjs). Run `npm run probe:selection-copy` to compare the selection that the /gpu lifting copy draws with Chrome's native selection of the same characters, across fonts, colours, sub-pixel phases, blocks at sub-pixel offsets inside their layer, and DPR 1 and 2. Any differing pixel fails, except up to four levels on a selected line's first and last device column, as gate:handoff-fidelity accepts (decisions.md #98), and glyph ink that Chrome itself clips on the live block under a Custom Highlight over the same range (decisions.md #120). `SELECTION_COPY_FAULT=no-highlight-clip` and `SELECTION_COPY_FAULT=copy-clip` are its deliberate faults. It compares page paint, not the canvas capture.
- [ride-glyph](ride-glyph/run.mjs). Run `npm run probe:ride-glyph` to check, on a page with no Munari code, that a fixed composited box under a 0.3 px translated ancestor draws the handoff fixture's form differently from the page, at DPR 1 and 2 and for either `transform-origin`, while a box inside the slot, a sibling with the slot's geometry, and the fixed box with the form 260 px further right draw it exactly (decisions.md #113). It prints each count and fails when one of those facts stops holding. `RIDE_GLYPH_FAULT=no-shift` drops the shift and must fail. It compares page paint only.
- [lift-recuts](lift-recuts/run.mjs). Run `npm run probe:lift-recuts` to count, per root lift and landing of the handoff fixture, the capture store's size changes and paints. It fails a handoff that re-cuts a store which ends at its starting size.
- [placeholder-rebuild](placeholder-rebuild/run.mjs). Run `npm run probe:placeholder-rebuild` to measure, on the gallery at DPR 1, the main-thread ms and sampled JavaScript KB per second that root page copies cost while the page holds the cards and during crossings, and, on Cutaway, while the scene holds a spec sheet that scrolls every frame. It asserts nothing, and it does not count the DOM nodes a clone creates or the capture a changed copy causes.
- [materials-entry](materials-entry/run.mjs). Run `npm run probe:materials-entry` to record every page frame of the switch to gpu-studio's materials tab, cold and warm, on both engines at DPR 1 and 2, for each `SurfaceReveal` entry (decisions.md #108). With the default entry a card may show only the previous tab, the empty background or its settled look. With `keepPrevious` it may show only the previous tab or its settled look, and so may the whole stage. With `maxWaitMs={0}` its first look after the press must be its page look, then its settled one, and no third. The page look is recorded first, on each engine and scale, in a page where no materials card lifts. Each page load also clicks the materials tab and then the flight tab at once. That switch must end on the flight tab, and with `keepPrevious` never leave it. Each deliberate fault must fail every switch it targets, by the rule it names. `reveal-early`, `previous-draws`, `page-body-lift` and `page-hidden-lift` must fail on pixels. `bounce-hides` must fail on React's duplicate-key error, because the Stage images miss the content it hides; `SurfaceReveal.test.tsx` checks that content. It prints, without asserting, how many frames and ms the switch takes to settle. Cards are judged on their page boxes, so a card drawn outside its box is not seen.
- [lift-cover](lift-cover/run.mjs). Run `npm run probe:lift-cover` to count, on every submission of the /gpu entry, the Surfaces whose page copy another Surface's color-written card covers while the hidden one is stacked above it. `coverCases.ts` names the three cases: a card lands while the one above still lifts, a card that already landed covers one lifting above it, and a card covers one held on the page. `MODE=survey` loads each /gpu lab scene, clicks its tabs, hovers and clicks its Surfaces and scrolls, then reports how many loads show each case; it asserts only that submissions were recorded. `MODE=fixture` switches gpu-studio to its materials tab with the page-first entry, where Glass Refract sits over Backdrop Signal. Without a fault, and under the `late-glass` stress that makes the glass land last, no case may show (decisions.md #111). Each deliberate fault must show its case on that pair in every switch, and no case it does not declare. The `failed-glass` stress rejects the glass's material, and the card below must land without waiting. The `stalled-glass` stress lifts the glass for 8 s, and the card below must wait its own 2 s bound, however long the glass has lifted. `slow-stalled-glass` does the same at about 4 frames a second, where the bound must still be timed in ms (decisions.md #114). decisions.md #111 lists every stress and fault. Both modes print the landing law's time per submission and how long each Surface it withheld waited. Coverage is the card quad's bounding box; shadows, pads, aprons and deformed meshes are not counted. A Surface that submitted nothing is ranked where its card would sort at rest, and a tie is reported as unranked. `BINDING=root` records the three.js entry instead: its survey loads the root lab scenes, and its fixture loads `root-fixture/`, two overlapping cards on one SurfaceCanvas, with `root-late-front` and `root-late-front-unseen` as its stress and fault. `FRONT=physical` draws that fixture's front card with a physical transmission material, so the two cards build different pipelines.
- [webgl-queue](gpu-runtime/webglQueue.mjs). Run `node instruments/gpu-runtime/webglQueue.mjs` to count, on lab scenes with `navigator.gpu` hidden so three.js falls back to WebGL, the frames the page drew that the GPU has not finished, with fences, and the longest gaps between animation frames. `GL=swiftshader` (the default) renders through SwiftShader and `GL=default` through the machine's GL; `COST=1` instead times the page's own fence calls, which on a three.js root are #116's pacing. It reports and does not fail; `gate:gpu`'s pacing check is the acceptance check.
- [resize-sharpness](resize-sharpness/run.mjs). Run `npm run probe:resize-sharpness` to score every page frame after a Surface grows half a pixel in the scene, on both bindings and engines, against the page it lands on. It records on the platform recorder and must show every page frame from before the resize to its settle; a recording that skips one is made again, up to three times, then the probe fails. `RESIZE_SHARPNESS_FAULT=drop-frame` drops one page frame to check that. After the first changed frame, which may hold the carried old raster, every frame must match, and one must match before the 100 ms settle cut. Each case also runs on a form whose outline paints outside its box, so its capture is padded (decisions.md #97). Device scale 1 only.
- [idle-zero](idle-zero/README.md)
- [idle-render](idle-render/README.md)
- [gpu-hit-frame](gpu-hit-frame/README.md). Run `npm run probe:gpu-hit-frame` to measure, on gpu-studio's moving fisheye lens, how often the row a press's raycast hits differs from the row the newest GPU-finished frame shows under the pointer.
- [lens-mesh-cost](lens-mesh-cost/run.mjs). Run `npm run probe:lens-mesh-cost` to measure the main-thread ms per frame that the fisheye, slider and gpu-studio lens scenes spend while their lens sweeps, and the main-thread ms before each scene's first presented frame. `ROUNDS` and `DPR` set the repeats and device scale. It asserts nothing and reads no GPU time.
- [deform-mesh-cost](deform-mesh-cost/run.mjs). Run `npm run probe:deform-mesh-cost` to measure, in Node, the ms each CPU-deformed scene mesh (genie, gpu-studio genie, tear planner, frontier peel, postcard paper, review notes wrapped and peeling) spends per deform at the segment counts its scene declares, at rest (a pose that moves no vertex) and moving. `REPEATS` sets the runs. It asserts nothing and leaves out the browser's upload of the positions.
- [page-layer-cost](page-layer-cost/README.md)
- [frame-surface](frame-surface/README.md)
- [logo-first-press](logo-first-press/README.md)
- [genie-film](genie-drain/README.md)
- [genie duplicate drag](genie-drain/README.md)
- [genie shadow handoff](genie-drain/README.md)
- [Screencast recording](screencastRecording.md)
- [Video Surface handoff](gpu-flight-handoff/held-input.mjs). Run `node instruments/gpu-flight-handoff/held-input.mjs` for page input, the first GPU video frame, and native fallback resource checks. Timings begin with decoded media and a ready renderer. Warm-up step time ends at submission and excludes GPU completion.
- [genie pose flash](genie-drain/README.md)
- [genie restore flash](genie-drain/README.md)
- [knobs-hz](knobs-hz/README.md)
- [api-instance lifecycle](api-instance/README.md)
- [knobs-resize](knobs-resize/README.md)
- [dom-surface-demand](dom-surface-demand/README.md)
- [texture-uploads](texture-uploads/README.md)
- [degraded](degraded/README.md)
- [lab-interactions](lab-interactions/README.md)
- [demo-controls](demo-controls/run.mjs). Run `npm run gate:demo-controls` to check the main controls of each public demo, listed in [controls.mjs](demo-controls/controls.mjs), on both capture engines at 1280 x 800 and on a 390 x 844 touch phone. Each control must take the pointer at its centre and across at least 24 px each way (WCAG 2.5.8), found by moving a real pointer to the ends of a 24 px window around the centre, and Tab must reach it. A demo in the catalogue with no entry fails. `npm run gate:fault -- demo-controls small-grip`, `grip-23`, `handle-20`, `untabbable` and `opening-never-lands` are its deliberate faults. Before locating controls, it waits up to 30 s for each one to be shown and for a demo's opening to finish, such as Review notes' pinned notes reaching the teapot. [demo-controls.yml](../.github/workflows/demo-controls.yml) runs it on four runners, one per engine and size. It does not check that a key operates the control.
- [home-stage](home-stage/README.md)
- [genie-film-reorder](genie-drain/README.md)
- [lifting-pointer](lifting-pointer/README.md)
- [stress-page](stress-page/README.md)
- [fisheye-pointer](fisheye-pointer/README.md)
- [slider-drag](slider-drag/README.md)
- [gallery-pointer](gallery-pointer/README.md)
- [refraction-arriving](refraction-arriving/README.md)
- [crystal-pointer](crystal-pointer/README.md)
- [plume](plume/README.md)
- [marble-hand](marble-hand/README.md)
- [hold-object-keys](hold-object-keys/README.md)
- [environment-bake](environment-bake/README.md)
- [live-bake-stall](live-bake-stall/README.md)

Set `HELD_INPUT_VIDEO_URL` to a repository clip served by the fixture’s Vite server to replay the first-frame check.

```sh
HELD_INPUT_VIDEO_URL=/.scratch/verify/fixture-4k.mp4 node instruments/gpu-flight-handoff/held-input.mjs video-pixels
```

Run `npm run probe:surface-status` to check per-Surface reasons, recovery, callback replacement, and status delivery when the renderer chunk cannot load.
