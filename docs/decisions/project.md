# Decisions: project, packaging and tests

Rules for the repository shape, the published package, the kernel boundary, and what counts as evidence. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="1"></a>

## #1 — Public packages, with three as a peer

Two public packages ship from this repo: `@petepetrash/munari` (built from `packages/react`, including the `./gpu`, `./advanced`, `./snapdom`, and `./style.css` subpaths) and `@petepetrash/munari-cli` (built from `packages/cli`, providing the `munari` registry CLI, `/author` + `/finish-author` TypeGPU authoring helpers, and AOT `*.material.gen.ts` compiler). `@munari/core` (`packages/core`) is the internal zero-dependency kernel bundled into `@petepetrash/munari` and never published on its own. `registry/` holds copyable source packs, and `apps/lab` / `instruments/` hold the consumer lab and verification probes.

`three` and `@react-three/fiber` are peer dependencies, optional when using `@petepetrash/munari/gpu` (`#84`), so a consumer app keeps one copy of `three` when using 3D scenes and pays zero `three` weight when targeting WebGPU directly. The root Three.js binding remains specific to Three.js with no renderer-abstraction layer: the DOM stays the retained content.

<a id="2"></a>

## #2 — The conformance suite defines kernel laws

A kernel law is defined by its contract in `tests/conformance/<layer>/`, not by its implementation. Layers run in dependency order: mapping, paint, pointer, transfer, chrome, physics. A suite lands in the same commit as the law it pins. Changing a pinned number needs a new measurement and a decision entry.

Each retained test names a material behavior, detects a credible failure, and uses an independent oracle. Measured numbers outrank arguments. A number copied from the implementation proves nothing.

Browser recordings for the Genie gates (`gate:genie-*`) go through `instruments/screencastRecording.ts`. It scores images in batches of at most eight, which keeps decode messages under DevTools' 100 MB buffer. Coverage means every page frame in the interval appears in a recorded image; a gap limit in milliseconds does not establish it. The pose check's pixel budget is 2%: correct frames measure about 1.1%, and stale-pose controls measure 4.8% or more.

<a id="4"></a>

## #4 — Core speaks in structural shapes that three satisfies

`@munari/core` never imports `three`, not even as a type. Every vector parameter is a minimal structural interface, such as `Vec3Like` or `Vec3Readonly` in `src/math/vec3.ts`, which three's objects satisfy by shape. Out-parameters are generic, so a `THREE.Vector3` passed in comes back as a `THREE.Vector3`. Where core must allocate, it allocates its own minimal `Vec3`. A richer vector vocabulary means growing `Vec3` deliberately.

<a id="6"></a>

## #6 — The root entry is curated, and `/advanced` re-exports the kernel whole

`@petepetrash/munari` exports what a Surface author needs and nothing else. `@petepetrash/munari/advanced` re-exports the whole kernel plus lower-level parts such as `FrameSurface`. `packages/react/src/index.test.ts` pins both export lists by name, so adding an export edits that test. A name enters the root entry only when a lab scene consumes it. Scene recipes with tuned values belong in `registry/`.

The corner mask has a JavaScript form, core's `surfaceRadiusSd`, and a node twin, `surfaceRadiusMask()` in `lib/surfaceRadius.ts`. Both compute the same distance, so a ray and a fragment agree on where a corner ends. The conformance suite pins the JavaScript form.

<a id="7"></a>

## #7 — The kernel grows only when a consumer needs it, and sets no globals

The kernel's public surface grows only when a consumer arrives with the need. Each addition brings its contract in the same commit.

`paintStats()` returns per-source paint counters. An empty list after a lifecycle shows that nothing is still painting, and paint deltas feed `gate:idle-zero`. The kernel exports the function and sets nothing on `window`. The lab exposes it as `window.__munari.stats` in `App.tsx`.

<a id="9"></a>

## #9 — Focus ships as imported API

The focus and spatial-navigation mechanism (`FocusScene`, `FocusGroup`, `focusTree`, `spatialNav`, `tabbables`) ships from `packages/react` as imported API. A `registry/` copy would be a second source of truth. `docs/focus.md` is its contract, and its tests sit beside the modules in `packages/react/src/lib/`. The tuned scene recipe (`FocusOrbitRig`, `arcLayout`, `cameraPose`) is the copyable pack in `registry/focus-orbit`.

<a id="10"></a>

## #10 — `registry/flight-card` is documentation until a second consumer exists

`registry/flight-card` ships a README, not copyable source. The card's physics, shader and density driver stay in `apps/lab/src/scenes/flight` with their tests. Extracting a reusable component needs a second consumer to size it. The README lists what lives where and the rules an extraction must keep. A claim in a registry README is enforced only when a test in `tests/registry/` reads it.

<a id="11"></a>

## #11 — The published package is staged, with the kernel bundled inside

`npm run build` bundles `packages/react` into `packages/react/dist` with `@munari/core` inlined and writes the publish manifest there. Publishing runs from that folder. `three`, `@react-three/fiber` and `react` stay external, because three uses `instanceof` checks and a bundled second copy fails silently. `packages/react/scripts/stage-manifest.mjs` fails the build if an emitted entry still imports `@munari/core`.

The workspace manifest stays `private: true` with `exports` pointing at `src/`. The lab then imports the library with no alias, and a missing export fails the lab build.

<a id="32"></a>

## #32 — A law with one consumer lives with that consumer

A pure law that has one consumer and names that consumer's modes, gestures or tuning lives beside that consumer, with its tests. A tested law that one demo uses still belongs to that demo. Core keeps what describes Munari itself: capture, coordinate mapping, pointer relay, handoff, CSS chrome measurement, and the 1D control physics behind the published `Dial`.

<a id="37"></a>

## #37 — A kernel law needs a caller, and a declared part needs a presenter

A kernel law with no caller is removed together with its conformance contract. Wiring up a caller is the remedy only when the law's absence would leave a gap in enforcement. Restoring a removed law needs its caller and its contract in one commit.

The part ledger is such a gap. A Surface with a declared part and no registered presenter must not pass the readiness gate. `SurfacePartSet` in core, and `expectPart` and `registerPartPresenter` on the store, enforce this.

<a id="38"></a>

## #38 — Agent tooling uses the existing owners and states its limits

Agent-facing work uses the same content, control and evidence owners as consumer code. An agent requests application intent, then checks the relevant receipts and the visible result. There is no second mutable state and no setter that can fake readiness or a hold. Scene tuning stays scene policy. A new observation is a bounded, read-only view that claims no work and retains no sources by default.

`docs/system-model.md` names ownership and evidence. `docs/agent-workflow.md` routes a task to its control and check. `docs/agent-system-plan.md` is unbuilt except where a stage records its status. A pilot that adds state, idle work or required reading without an observed benefit is removed (#37).

<a id="84"></a>

## #84 — `@petepetrash/munari/gpu`, Material Manifests, and `munari` CLI

Pages that target WebGPU without a Three.js scene import `@petepetrash/munari/gpu` (`SurfaceCanvas`, `Surface`, `createPageTarget`, `usePageTarget`, `createManifestDriver`, `createDynamicManifestDriver`, `unlitSurfaceManifest`, `createSurfaceLight`, `pixelGridSnap`). It runs directly over `@munari/core` (`gpuSurface` payload: `74,686 B` gzip loaded, `16,338 B` React-external + `96,382 B` gzip deferred for finishes, 64×64 LTC softbox tables, lazy native pointer routing, and `gpuEngine`, vs `541,089 B` gzip loaded on the Three.js `surface` entry) with `three`, `@react-three/fiber`, and `@zumer/snapdom` optional and excluded by bundle and boundary checks.

Material authors edit standalone TypeGPU `*.material.ts` modules from `registry/materials/` (installed cleanly via `packages/cli` — `@petepetrash/munari-cli` `init`, `list`, `add`, `compile`, `check`), which `unplugin-typegpu` compiles ahead of time into zero-dependency `*.material.gen.ts` manifests with static WGSL and `DataView` uniform packers verified byte-for-byte against `typed-binary` (`0` TypeGPU runtime modules in app bundles).

The `/gpu` host enforces a strict two-stage crossing without `flushSync` (`'lifting'` write-free warm-up keeping the live DOM node on the page with a synced visual snapshot in `captureRoot` — falling back to an `inert` placeholder only for uncloneable media/shadow subtrees — until current capture within `500 ms` `CURRENT_CAPTURE_WAIT_MS` `#65` and shadow + material readiness → frame-start promotion to `'gl'` → Stage-2 `'now'` receipt seeds `:hover` (`seedHoverFromPage`) and `:active` (`seedActiveFromPage`) without click synthesis, moves the live node via `moveRetained` (`insertRetained` for `dockSourceHost` `#35`), and hides the pinned page slot while deferring `onPresentationChange` and GPU slot disposal via `deferPostRender`/`deferDispose`), supports single-tree `target?: PageTarget` slot moves preserving DOM identity and focus, supports `pointerRoute?: 'relay' | 'auto'` via lazy `gpuNativeRoute` (`routeFor`/`pointerRouteHandoff` over pre-allocated zero-allocation viewport matrices), allocates zero capture/GPU sources while idle (`inScene={false}`), and keeps engine/tick/pointer orchestration behind the `gpuEngine` dynamic import. It applies DPR 2 `pixelGridSnap`, degrades gracefully to live page HTML when WebGPU is unavailable or after repeated `device.lost` within `10 s` (`#73`), and shares one uniform point-key shadow rig across `/gpu` (`resolveShadowLight` returning `null` when key is disabled/`lighting="none"`, continuous `36 px` smoothstep crossfade from 2D Gaussian rounded-corner CSS `box-shadow` layers to cast shadow on `z = 0`, and prewarmed lazy `./surfaceSilhouetteShadow` `128×128` `r8unorm` vertex-reusing silhouette blur for CLI-flagged `deformsVertices` manifests and deformed `ctx.deform()` geometries).

Verified end-to-end in Chrome (`STRICT_CAPABILITY=1`) by `instruments/gpu-runtime/run.mjs` (`npm run gate:gpu`), `instruments/gpu-film/run.mjs` (`gate:gpu-film`, macOS hardware GPU `meanAbsDiff 1.63 / p95 1.67`, Linux SwiftShader CI `meanAbsDiff 4.31 / p95 2.33`; tolerance `meanAbsDiff < 5.5 && p95AbsDiff <= 6`, post-return `< 0.25` / max `<= 2`), `instruments/gpu-flight-handoff/run.mjs` (`gate:gpu-flight-handoff`), and `instruments/gpu-shadow-probe/run.mjs` (`probe:gpu-shadow`: `flightIdleSources: 0`, `flightFirstFrameMs: 90.6 ms`, drag `16.14 ms` mean / `17.3 ms` p95, crumple `16.68 ms` mean / `17.8 ms` p95; measures main-thread rAF cadence and lift-to-hide latency while GPU pass time is measured separately via `gpuTimer`).

<a id="85"></a>

## #85 — Per-draw external video bindings (`importExternalTexture`) in `/gpu`

`createDynamicManifestDriver(manifest, slots, options?)` supports `kind: 'external-texture'` slots (`HTMLVideoElement | VideoFrame`) alongside ordinary 2D slots so `/gpu` materials can sample video through WGSL `texture_external` and `textureSampleBaseClampToEdge()` without an app-managed full-frame `copyExternalImageToTexture` copy. Because a `GPUExternalTexture` expires at the end of the JS task that imports it and an ordinary 2D `GPUTextureView` cannot satisfy an `externalTexture` layout entry, Munari includes binding kind (`2d` vs `ext`) in both `@group(1)` layout keys and pipeline cache keys, and imports every external source inside `pipelineFor` → `extraBindGroups` in the synchronous `renderer.render()` task that encodes and submits the pass.

When any external slot is `null`, lacks a decoded frame (`readyState < 2` or zero dimensions, observed on 1 of 52 frames across an M2 hardware Chrome loop wrap), or throws on `importExternalTexture()` (logged once per source and error name in non-production), the driver swaps cleanly either to `options.fallback` or to a shared per-device `2×2` transparent `VideoFrame` (or skips the draw if `importExternalTexture` is absent). Because pass classification (`needsBackdrop`) and vertex attributes are read at frame start before `pipelineFor` runs (and callers may spread-wrap materials), `options.fallback` requires at least one external slot and must match the primary manifest on `needsBackdrop`, `sampleViewFormat`, and vertex attributes. Caller-owned offscreen passes on the same `GpuRenderer` call `importExternalVideoTexture(renderer.device, source, colorSpace?)` inside the task that submits the pass.

An external slot sourced from an `HTMLVideoElement` imports on every draw, even when the frame has not changed. Its `GPUExternalTexture` expires at the end of the task that imported it, even on a paused video. Submitting it in a later task without importing again fails with "External texture used in a submit is not active". Chrome returns the same object while the frame is unchanged, and importing it again keeps a bind group that holds it valid. So the slot rebuilds `@group(1)` only when an import returns a different object or a 2D view changes. `VideoFrame` sources follow the same code but were not measured.

Measured on Apple M2 hardware Chrome 159 with three runs of `STRICT_CAPABILITY=1 node instruments/gpu-video-import-cadence/run.mjs`. Its raw WebGPU check confirms both platform rules on a paused video. The fixture draws 6 cards, each playing its own copy of `film.mp4`, for 9 paired rounds of 3 s. Each round compares this code against the same code with the rebuild forced on every draw, which is what the slot did before. Group-1 bind groups fell from 6 to 2.5 per render while playing, matching the 2.5 video frames presented per render summed over the 6 cards. While paused they fell from 6 to 0. Imports stay at 6 per render. An import that returns the object already bound takes under 5 µs, the timer's resolution. One that returns a new frame takes a median 15 to 25 µs. The `render()` CPU saving is too small to resolve reliably at 6 cards. The three runs gave medians of 0.015, 0.034 and 0.043 ms per render, and two of their three 95% bootstrap intervals include zero. GPU pass time is unchanged at about 0.06 ms. The built `packages/react/dist/gpu/externalTexture.js` grows by 160 B gzip, and `npm run gate:payload` shows no change in any budgeted entry.

Sampling `texture_external` costs more per tap than sampling an `rgba8unorm` copy of the same frame. The same runs timed a 1920×1080 pass over a paused 600×396 `film.mp4` frame for 40 rounds each, rotating the order. At one tap per pixel it took 0.60 to 0.62 ms against 0.092 to 0.108 ms. At five taps it took 3.67 to 3.91 ms against 0.34 to 0.35 ms. The median per-round ratios were 5.8× to 6.7× at one tap and 10.7× to 11.0× at five. Each extra tap cost 0.77 to 0.83 ms through `texture_external` and 0.060 to 0.063 ms through the copy, 12× to 14×. The external path includes the YUV-to-RGB conversion that the copy does once at copy time. These figures come from one clip, one resolution and closely spaced taps.

A `kind: 'video-copy'` slot binds the same sources as `texture_2d<f32>`, read with `textureSampleLevel()`. It copies each new frame once with `copyExternalImageToTexture` into an `rgba8unorm` texture the slot owns, in the render task before the draw is encoded. A frame is new when the element's `requestVideoFrameCallback` reports a different `presentedFrames`, or when a `VideoFrame` source is a different object. Without a new frame the slot reuses the texture and its bind group. An element without `requestVideoFrameCallback` is copied on every draw. The texture is reallocated when the video's size changes, and destroyed by `clear()` and on dispose. A `null` source, or an unready one before the first copy, binds `options.fallback` or a shared transparent 1×1 `rgba8unorm` texture. Once a frame is copied, an unready source or a failed copy keeps the last copied picture, so a loop wrap does not flash the fallback; a failed copy warns once per source and error name in non-production.

The copy is a slot kind, not an option on `'external-texture'`, because the WGSL binding type changes with it. The shader must declare `texture_external` for one and `texture_2d<f32>` for the other, so an option would let one slot kind bind two layouts. The kind names what the shader declares, and layout and pipeline keys follow it with no flag to inspect. A copy slot shares the `2d` key with ordinary 2D slots, whose layout entry is identical. Copy state belongs to one slot of one material: two materials reading the same video each copy it. Sharing a copy per source would need a per-renderer cache keyed by source, which is not built.

Measured on Apple M2 hardware Chrome on 2026-12-01 with three runs of `STRICT_CAPABILITY=1 node instruments/gpu-video-import-cadence/run.mjs`. With 6 copy-slot cards playing, the slot made 2.5 copies per render, equal to the 2.5 video frames presented, and none while paused. It built no group-1 bind groups after the first while playing or paused, and made no imports. A fault that copies on every draw made 6 copies per render and fails the run. The fixture's canvas pass took a median 0.043 to 0.045 ms at one tap and 0.054 to 0.056 ms at five, against 0.059 ms and 0.200 to 0.204 ms through `texture_external`. In the 1920×1080 pass each extra tap cost 0.059 to 0.077 ms through the copy and 0.77 to 0.87 ms through `texture_external`, 11× to 13×. Each copy of a 600×396 frame costs a median 0.18 ms of GPU time when several are submitted back to back. A lone copy widens the gap between its neighbouring submissions by a median 0.26 to 0.30 ms, which includes queue scheduling. A copy takes 0.015 to 0.04 ms of CPU. So the copy pays for itself once a shader samples the frame more than once per pixel or redraws a frame without a new one.

With nearest filtering at the clip's own 600×396, the copy matches `texture_external` exactly: no channel of any pixel differs. A copy into `display-p3` differs by up to 26/255 and a flipped copy by up to 247/255, and the run fails on either fault. With linear filtering the two paths differ by up to 2/255 at a 5×5 grid, 14/255 at the worst pixel and 0.24/255 on average, because `texture_external` filters the YUV planes and the copy filters 8-bit RGB. That comparison is reported, not asserted. The `/gpu` modules in `packages/react/dist` grow by 1,455 B gzip in total; `npm run gate:payload` shows no change in any budgeted entry. One H.264 clip on `HTMLVideoElement` was measured; the `VideoFrame` path is covered by unit tests only.

Measured on Apple M2 hardware Chrome (`STRICT_CAPABILITY=1 node instruments/gpu-external-video/run.mjs`, 800×460 DPR 1 against `apps/lab/src/scenes/genie/film.mp4`, leaving aside browser-internal decoder/compositor conversions): `0` app-managed `HTMLVideoElement` copies, `firstFrameMs: 44.8 ms`, GPU canvas pass median `0.051 ms` (22 timed frames), parity vs `copyExternalImageToTexture` into `rgba8unorm` (`maxDiff: 1 / 255` full, `3 / 255` cropped, `1 / 255` scheduled reflection pass, `152` on Y-flip fault control), and `0` WebGPU validation errors. `gpuSurface` loaded gzip payload stays unchanged (`75,480 B`, `+0 B` delta; deferred chunk `97,707 B`).
