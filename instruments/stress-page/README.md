# stress-page

`npm run gate:stress-page` loads the lab's stress page (`?scene=stress`)
headless and runs every section at a fixed pressure, once per capture
engine. The page judges each section from what the library reports and
prints a pass or a fail for each check. The gate fails when any section
fails, or when the page throws.

A check the page cannot judge on its WebGPU adapter prints UNVERIFIED with
its reason. It fails nothing and never counts as a pass. On a fallback
(software) adapter, such as SwiftShader on a hosted runner, the glass
section's two pixel checks are unverified, and its registry and presenter
checks still run. On a hardware GPU, such as m2's Metal adapter, every
check runs. Pixel verdicts belong on a hardware GPU (decisions.md #112).

Each section exercises one feature or a group of features. Its pressure
pushes them past normal use: many Surfaces, rapid lift and return, resize
during a handoff, content that changes mid-capture, a renderer switch while
Surfaces are lifted, and a capture engine installed while sources are live.
`apps/lab/src/scenes/stress/stressSections.ts`
lists the sections and what each pressure step adds.
`stressCoverage.ts` maps every runtime export of the published entries to the
section that calls it, or to the reason it is not called, and its test fails
on an export the map leaves out.

## Running it

- `STRESS_PRESSURE` (1 to 8, default 2) sets every section's pressure.
- `STRESS_ENGINES` (default `native,snapdom`) names the documents to load.
- `STRESS_ONLY` (comma-separated section ids) runs only those sections.
- `STRESS_FAULT` serves the lab with one behavior broken (`sourcePatches.mjs`).
- `STRICT_CAPABILITY=1` fails when Chrome lacks html-in-canvas, instead of
  skipping the native document.
- `STRESS_DETAILS=1` prints every check's detail, passing ones too.
  materials-three's material-change check reports, without asserting, how
  long each calm change's materials took to settle and the main-thread time
  of each screen draw.

The pointer section presses the cards while they land, and lands them again,
up to 5 times, until a press is sent to a card that is still landing. It fails
as not tested when none is. The gate prints how many landings each binding
took as a `note` line on every run. A rising count means the check reaches
landings less often.

Each case is `<engine>:<section>`, plus `<engine>:page errors`.
`npm run gate:fault -- stress-page landing-keeps-scene` breaks the /gpu
landing so a Surface never returns to the page. It must fail handoff-gpu on
both engines and nothing else (`faults.mjs`).
`npm run gate:fault -- stress-page extra-attributes-replace-plane` makes a
/gpu draw bind a plane's extra attributes over position and uv when its
material declares none. It must fail materials-gpu on both engines and
nothing else; the storm gives every cell fisheyeLens only from pressure 2.
`npm run gate:fault -- stress-page finish-version-bump` makes a finish write
three's own `clearcoat`, so a finish change changes its tile's material
twice. It must fail materials-three's material-change check on both engines.
The check counts each write of a mesh's material, version, side or
environment, so it catches the fault at any frame rate.
`npm run gate:fault -- stress-page unset-attribute-draws` lets a /gpu draw go
ahead when its material reads an extra attribute the scene never set. It
must fail materials-gpu on both engines and nothing else.
`npm run gate:fault -- stress-page short-attribute-draws` lets it go ahead
when the scene set such an attribute one vertex short. It must fail
materials-gpu on both engines and nothing else.
`npm run gate:fault -- stress-page three-loss-before-page` makes a three.js
canvas call `onRendererLost` before its Surfaces return to the page. It must
fail device-loss-three on both engines and nothing else. No workflow runs it
(`instruments/ci/localOnly.ts`).
`npm run gate:fault -- stress-page frame-left-undrawn` makes a /gpu canvas
let one animation frame pass before each draw. It must fail motion's /gpu
rest clock check on both engines and nothing else. The check excuses a frame
the canvas held because the GPU was behind (decisions.md #116), so this fault
shows it still fails on a frame left undrawn for another reason.

In a browser, open the lab with `?scene=stress` to run sections by hand,
change the pressure, and switch the capture engine with `&capture=snapdom`.
A page cannot send itself real clicks, so the checks that need them read
"Not checked" there, and only the gate judges them. While a section runs, the
page ignores your mouse and keyboard apart from clicks, because a moving
mouse wakes a rest clock and would fail the checks that wait for rest.
Chrome draws no frames for a page that is minimized, covered or behind another
tab, so the run waits until the page shows again and repeats the section it
was in. Keep the window in front: Chrome sends no focus events to a window
without the keyboard, and the focus section then reads "Not checked".

The dev server saves each run in Vite's cache folder, as
`apps/lab/node_modules/.vite/stress-results.json`, and prints one line when the run
ends. The page also reports before each section, so after a crash the file
names the section that was running.

## What it leaves out

The gate fixes device scale at 1 and sends trusted pointer input only:
keys are synthetic `KeyboardEvent`s. It runs on WebGPU and does not cover
the WebGL 2 fallback. A section reads pixels only where its check needs
them, so a pass is not a fidelity check: gate:handoff-fidelity owns that.
