# Agent guide

Find your task in the table. It names the code to start from, the control to use and the smallest check that can prove you wrong. [AGENTS.md](../AGENTS.md) has the working rules. The [system model](system-model.md) explains who owns what, and what each signal proves.

In a checkout, use its own source and types, not an example from another version. An installed `@petepetrash/munari` carries its README, `llms.txt`, a skill and its type files, but no repository docs or registry. If you need one of those, read it at the matching release tag, not on `main`.

Before adding a feature, apply the [product principles](product.md). Start with the developer's existing component and animation tools. Name the rendering or input problem a simpler approach cannot solve.

Then choose the [presentation relationship](system-model.md#choose-the-presentation-relationship-first). Keep content and gestures native where the effect does not need a handoff.

## Find the owner of a task

| Task | Start here | Control | Smallest check |
|---|---|---|---|
| Product, onboarding or release copy | [Product review](product.md#review-before-merging-or-announcing), [development](development.md) | Published entry, working example and fallback | `npm test -- tests/docsIntegrity.test.ts`, then check the affected installed package or lab page |
| First Surface | [README](../README.md#your-first-surface), [WebGPU exports](../packages/react/src/gpu.ts), [Three.js exports](../packages/react/src/index.ts), [typed examples](../tests/surfaceTypes.tsx) | `inScene` and callbacks on `Surface`. Trees apart from it use `useSurfaceHandle()` or `createSurface()` | Typecheck the app, then try the gesture and the native fallback |
| Move content between page and scene | [Handoff rules](../tests/conformance/transfer/crossing.test.ts) | `inScene` asks. `presentation` and `onPresentationChange` confirm | `probe:api-composition-check`, `gate:dom-surface-demand` for updates, `gate:lifting-pointer` for input |
| `/gpu` Surface | [`/gpu` guide](gpu-runtime.md), [exports](../packages/react/src/gpu.ts) | One `Surface` in a `SurfaceCanvas`, read through `onStatusChange` | `gate:gpu` |
| Draw around or over a Surface | [Surface effects](surface-effects.md), [Effects demo](../apps/lab/src/scenes/effects/Effects.tsx) | `effects` and `defineSurfaceEffect` from the chosen entry | List and landing tests, then `probe:effects-list` for a rendering change |
| Drive a Surface from app state | [Status and motion](observing-a-surface.md#drive-the-motion-yourself) | `onFrame` and `requestGpuFrame` on `/gpu`, `useSurfaceDriver` for the Three.js handoff | Change the value after idle, reverse it and check the return to rest |
| CLI setup and shader instructions | [CLI guide](../packages/cli/README.md), [authoring skill](../packages/cli/SKILL.md) | Packaged examples and commands | `npm test -- tests/docsIntegrity.test.ts tests/registry/materialsCli.test.ts` |
| Compiled `/gpu` material | [CLI guide](../packages/cli/README.md) | A Material Manifest compiled by `munari` | `npm run gate:oracle -- <path to the .material.gen.ts>`. With no path it checks only the registry's materials |
| three.js material | [Material nodes](../packages/react/src/primitives/surface/surfaceMaterials.tsx) | `useSurfaceNodes()` or `useSurfaceTexture()` in `<Surface.Mesh material={...}>`, or `useSurfaceTextureOf(handle)` outside it | `gate:shaders`, then the scene's own check |
| Reflect or copy a page element | [Element capture](element-capture.md), [Marble Hand](../apps/lab/src/scenes/marble-hand/MarbleHand.tsx) | `useElementCapture()`, or `ElementSurface` on `/gpu` | `probe:element-capture` for the copy, `gate:gpu` for `ElementSurface` |
| Objects that follow the layout | [Anchors](../packages/react/src/primitives/surface/SurfaceAnchor.tsx), [Knobs](../apps/lab/src/scenes/knobs/Knobs.tsx) | Named anchors from the same paint | `gate:knobs-resize` |
| Bend a Surface | [Deformation](../packages/react/src/primitives/surface/surfaceDeform.ts), [decision #35](decisions.md#35) | Move vertices with `deformSurfaceGeometry()` in the frame loop, or `ctx.deform()` in `onFrame` on `/gpu` | `gate:stress-page` for three.js, `gate:fisheye-pointer` for `/gpu` |
| Pixels from the app's own canvas | [FrameSurface](../packages/react/src/primitives/FrameSurface.tsx) | Publish complete frames | `gate:frame-surface` |
| Physical controls and focus | [Dial](../packages/react/src/primitives/controls/Dial.tsx), [focus](focus.md) | The control's own state. The scene owns the camera | Their unit tests, then keyboard and pointer in the browser |
| Tune Plume or Marble Hand | [Plume](../apps/lab/src/scenes/plume/plumeTuning.ts), [Marble Hand](../apps/lab/src/scenes/marble-hand/marbleHandTuning.ts) | The existing panel | `gate:plume` or `gate:marble-hand` |
| Blurry HTML | [Sharpness](sharpness.md), [pixel grid](../packages/core/src/mapping/pixelGrid.ts) | Capture density and pixel position | `probe:sharpness` |
| Capture engines | [Capture engines](capture-engines.md) | `enableSnapdomCapture()` | `gate:capture-engines` |
| Loading | [Loading guide](loading-boundaries.md) | `<Loading>` | `loading.test.tsx`, then `gate:stress-page`. `probe:loading-matrix` measures load cost |
| Idle cost or leaks | [Paint counts](../packages/core/src/paint/paintStats.ts) | Compare `paintStats()` before and after | `gate:idle-zero` for cost at rest, `probe:api-lifecycle` for release after unmount |

[probes.md](../instruments/probes.md) lists every check.

## Prove the change

1. Say what the user should see, and what must stay the same: text, caret, who holds the content, other scenes' settings.
2. Pick an observation that tells success from the likely failure. A rising paint count does not prove that a reflection shows the heading.
3. Make the smallest complete change through the owner. When tuning, change one cause at a time and use the real panel and reset.
4. Wait for a state or a receipt, with a deadline. A fixed sleep proves nothing.
5. Check the result and a case that should fail. Say what you did not measure.

Open the real `?scene=` route. `?bare` can remove the content under test. Read [authoring](authoring.md) before you change captured markup.

## When something is wrong

| You see | Check next |
|---|---|
| No capture support | The native result. The enhanced path stays untested |
| `sceneReady` is false | `reason` and `waitingFor`, then a declared part with no presenter |
| `sceneReady` is true and the handoff waits | Whether every part's draw writes color to the screen. Then whether an overlapping Surface ([#111](decisions/landing.md#111)) or a `SurfaceReveal` ([#108](decisions/reveal.md#108)) holds it back |
| The texture changes and the picture does not | The material that reads it, the frame drawn, and the pixels on the canvas |
| Anchors are right at rest and jump during a resize | The paint and the placement in the same frame |
| The pointer misses a visible control | Coordinates, geometry, and who holds the input |
| Motion ends and old pixels stay | Whether the canvas drew once more after the Surface left |
| A recording freezes | Whether the recorder dropped frames, before you blame rendering ([platform #13](platform/chrome-faults.md#item-13)) |
| A gate exits 0 | Its output. A skip checked nothing |

Reuse an earlier result only if the revision, browser, scene, settings and viewport are the same. Clean up only the servers, pages and recordings you started.
