# Decisions: project, packaging and tests

Use the [product principles](../product.md) to decide which changes belong in the library.

Rules for the repository's shape, the published packages, the kernel's boundary, and what counts as evidence. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="1"></a>

## #1 — Public packages, with three as a peer

Two packages are published: `@petepetrash/munari`, built from `packages/react` with the subpaths `./gpu`, `./advanced`, `./snapdom` and `./style.css`, and `@petepetrash/munari-cli`, built from `packages/cli` with the `munari` command and the material compiler. `@munari/core` is the internal kernel, with no dependencies. It is bundled into `@petepetrash/munari` and never published alone.

`three` and `@react-three/fiber` are peer dependencies, so an app keeps one copy of three. They are optional, because `/gpu` needs neither (#84). The root entry is specific to three.js. There is no renderer abstraction, because the DOM is the retained model.

`tests/boundary.test.ts` and `gate:payload` check this.

<a id="2"></a>

## #2 — The conformance suite defines kernel laws

A kernel law is defined by its contract in `tests/conformance/<layer>/`, not by its implementation. The layers run in dependency order: mapping, paint, pointer, transfer, chrome, physics. A suite lands in the same commit as its law. Changing a pinned number needs a new measurement and a change to its decision.

Each test names a behavior that matters, detects a credible failure, and takes its expected result from somewhere other than the implementation. Measurements outrank arguments.

The Genie gates record the browser through `instruments/screencastRecording.ts`, which scores at most eight images at a time to stay under DevTools' 100 MB message buffer. Every page frame in the interval must appear in a recorded image. A time gap does not prove that. `gate:genie-pose-flash` allows 2% of pixels to differ: correct frames measure 1.13%, and stale poses 4.8% or more.

<a id="4"></a>

## #4 — Core speaks in structural shapes that three satisfies

`@munari/core` never imports `three`, not even as a type. A vector parameter is a minimal interface, such as `Vec3Like`, that three's objects satisfy by shape. Out-parameters are generic, so a `THREE.Vector3` passed in comes back as one. `tests/boundary.test.ts` checks the import.

<a id="6"></a>

## #6 — The root entry is curated, and `/advanced` re-exports the kernel whole

`@petepetrash/munari` exports what a Surface author needs. A name enters it only when a lab scene uses it. `/advanced` re-exports the whole kernel plus lower-level parts such as `FrameSurface`. `packages/react/src/index.test.ts` pins both lists, so adding an export edits that test. Scene recipes with tuned values belong in `registry/`.

The corner mask has two forms, core's `surfaceRadiusSd` and the node `surfaceRadiusMask()`. Both compute the same distance, so a ray and a fragment agree on where a corner ends.

<a id="7"></a>

## #7 — The kernel grows only when a consumer needs it, and sets no globals

Each addition to the kernel's public surface arrives with a consumer and its contract, in one commit.

`paintStats()` returns paint counters per source, and `gate:idle-zero` reads their changes. The kernel sets nothing on `window`. The lab exposes the function as `window.__munari.stats` in `App.tsx`.

<a id="9"></a>

## #9 — Focus ships as imported API

The focus and spatial-navigation parts (`FocusScene`, `FocusGroup`, `focusTree`, `spatialNav`, `tabbables`) ship from `packages/react`, because a `registry/` copy would be a second source of truth. [The focus guide](../focus.md) is their contract. The tuned recipe around them is `registry/focus-orbit`.

<a id="10"></a>

## #10 — The flight card stays in the lab until a second consumer exists

The card's physics and density code stay in `apps/lab/src/scenes/flight` with their tests, because a reusable component needs a second consumer to size it. Its bend shader ships on its own as the material `flight-card`. A claim in a registry README is enforced only when a test in `tests/registry/` reads it.

<a id="11"></a>

## #11 — The published package is staged, with the kernel bundled inside

`npm run build` bundles `packages/react` into `packages/react/dist` with core inlined, writes the publish manifest there, and publishing runs from that folder. `three`, `@react-three/fiber` and `react` stay external, because three uses `instanceof` and a second copy fails silently. `stage-manifest.mjs` fails the build if an entry still imports `@munari/core`.

The workspace manifest stays `private: true` with `exports` pointing at `src/`, so the lab needs no alias and a missing export fails its build.

<a id="32"></a>

## #32 — A law with one consumer lives with that consumer

A pure law that one consumer uses, and that names its modes, gestures or tuning, lives beside it with its tests. Core keeps what describes Munari itself: capture, coordinate mapping, pointer relay, handoff, CSS chrome measurement, and the 1D physics behind the published `Dial`.

<a id="37"></a>

## #37 — A kernel law needs a caller, and a declared part needs a presenter

Remove a kernel law that has no caller, with its contract. Add a caller instead only when the law's absence would leave a rule unenforced. The part ledger was such a case: a Surface with a declared part and no registered presenter must not become ready. `SurfacePartSet` in core and `expectPart` and `registerPartPresenter` on the store enforce it, and `surfaceHandle.test.ts` checks it.

<a id="38"></a>

## #38 — Agent tooling uses the existing owners and states its limits

An agent requests what the application wants, then checks the receipts and the visible result, as consumer code does. Tooling adds no second mutable state and no setter that can fake readiness or a hold. A new observation is read-only, bounded, and claims no work. Remove a pilot that adds state, idle work or required reading without a benefit someone observed.

[The system model](../system-model.md) names ownership and evidence, and [the agent guide](../agent-workflow.md) routes a task to its control and check.

<a id="112"></a>

## #112 — `gate:handoff-fidelity` judges only recordings on a software adapter

On a fallback WebGPU adapter, such as SwiftShader on a hosted runner, the gate judges only that every recording was made. It measures and prints the pixels, but they fail nothing, and it skips the run-on measurement. On a hardware adapter it judges every handoff, at 0 px apart from [the differences it accepts](fidelity-tolerances.md). The verdict comes from `isFallbackAdapter`, and a run whose adapter changes fails.

A software adapter's scene copy cannot match the page. CPU and GPU capture storage both failed, and an allowance wide enough would accept nearly any pixel.

CI runs the fixture recordings on the hosted runner in four shards. Run the lab scenes and every pixel verdict on m2's Metal adapter before a change to handoffs lands.
