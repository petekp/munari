# System model

What owns each kind of state in Munari, and what each signal proves. Read it when you do not know which part to change, or whether an observation is enough. The [glossary](../CONTEXT.md) defines the terms, and the [agent guide](agent-workflow.md) says where to start on a task.

The DOM keeps the content and its interaction. The app chooses what a gesture means and how visual values change. Munari decides which renderer shows the content at each moment. See [what belongs in Munari](product.md).

## Two bindings over one core

Both entries run the same rules from `@munari/core`. They differ in what draws the scene.

| Question | Root entry, `@petepetrash/munari` | `/gpu` entry, `@petepetrash/munari/gpu` |
|---|---|---|
| What renders the scene? | three.js `WebGPURenderer` in a React Three Fiber canvas ([#69](decisions/renderer.md#69), [#72](decisions/renderer.md#72)) | Munari's own WebGPU passes (`gpu/webgpu.ts`) |
| What else can the scene hold? | Any three.js object | Surfaces only |
| What draws a Surface? | `Surface.Mesh` with a node material or a finish ([#71](decisions/renderer.md#71), [#79](decisions/renderer.md#79)) | The Surface's own plane, unlit, with a finish or with a compiled material ([#84](decisions/gpu.md#84)) |
| How is content declared? | `Surface` with `Surface.HTML`, `Surface.Mesh` and `Surface.Scene` ([#43](decisions/surface.md#43)) | One `Surface` element around one tree |
| What does an app install besides React? | `three` and `@react-three/fiber` ([#1](decisions/project.md#1)) | Nothing |
| How does an app read status? | `useSurfaceStatus()` | `onStatusChange` |

Both share the status type ([#117](decisions/status.md#117)), the registry that resolves a `canvasId`, page targets, lights and finishes. On both, overlapping Surfaces that cross together land together ([#111](decisions/landing.md#111)).

## One owner for each kind of state

| Owner | Owns | Does not |
|---|---|---|
| App or recipe | Content state, the `inScene` request, gestures, animation curves and visual parameters | Say that a draw succeeded, or force a release |
| Surface identity (`useSurfaceHandle`, `createSurface`) | A stable reference across separate trees | Own DOM or GPU resources |
| Surface declaration | Its parts, its request and its callbacks | Own the scene's material |
| Source | The capture, its texture, painted size, density and measured outline, shadow and corners | Own app state or what is visible |
| Presenter: `Surface.Mesh`, or the `/gpu` Surface's plane | Mesh, material, placement, hit region and draw evidence | Own the source, or decide when the hold moves |
| Canvas host: `SurfaceCanvas` | The renderer, registration, pending work and the final presentation | Own content or scene motion |
| Core | The rules for coordinates, paint, pointer, handoff, measurement and physical controls | Hold a demo's settings |
| Instrument | One measurement and its limits | Change a rule to make a check pass |

Where the code lives:

- Root: [handle and state](../packages/react/src/primitives/surface/surfaceHandle.ts), [declaration](../packages/react/src/primitives/Surface.tsx), [source](../packages/react/src/primitives/surface/surfaceSourceRuntime.ts), [presenter](../packages/react/src/primitives/surface/SurfaceMesh.tsx), [host](../packages/react/src/primitives/surface/surfaceHostRegistry.ts).
- `/gpu`: [declaration](../packages/react/src/gpu/Surface.tsx), [crossing and resources](../packages/react/src/gpu/surfaceRuntime.ts), [per-frame draw and evidence](../packages/react/src/gpu/surfaceTick.ts), [canvas](../packages/react/src/gpu/SurfaceCanvas.tsx), [host](../packages/react/src/gpu/host.ts).

## Choose the presentation relationship first

| Intent | Entry | Use |
|---|---|---|
| Move page content into the scene and back | Both | A `Surface` with `inScene`. The page keeps the hold until the scene proves its draw |
| Draw a page element's copy where it stands | `/gpu` | `ElementSurface` ([#124](decisions/element-copy.md#124)) |
| Show the page and a scene copy together | Both | `useElementCapture` on the element, or `ElementSurface exclusive={false}` on `/gpu`. The element keeps its keyboard and accessibility |
| Show content only in the scene | Both | `SceneSurface`, or a `/gpu` `Surface` with `exclusive={false}` |
| Use page content in a reflection or another material | Both | `useElementCapture` or `CaptureContent`, or `useGpuDomTexture` on `/gpu` |
| Let another material draw a Surface's content | `/gpu` | `textureRef` with `drawInScene={false}` ([#95](decisions/sampled-surfaces.md#95)) |
| Use pixels from a canvas the app draws | Root, `/advanced` | `FrameSurface`, publishing complete frames |

## What each signal proves

| Question | Read | What it does not prove |
|---|---|---|
| Can this browser capture DOM? | `useCaptureSupport()`, `supportsCapture()` | That a capture succeeded or looks right |
| What did the app ask for? | `SurfaceStatus.requestedInScene` | Who holds the content |
| Who shows the content? | `SurfaceStatus.presentation`, `onPresentationChange` | Material quality or occlusion |
| Why is it not in the scene? | `reason` (a refusal) or `waitingFor` (a wait that needs no change from the app) | That the wait ends soon |
| Has every part made its first draw? | `sceneReady`, and `onReady` on the root entry | That color reached the screen |
| How far has it moved? | `progress`, and `onMotionComplete` on the root entry | Presentation or cleanup |
| Which pixels and boxes belong together? | Receipts, painted size and anchors ([#136](decisions/anchors.md#136)) | That the live layout matches an older texture |
| Is capture doing work? | Changes in `paintStats()`, from `/advanced` or `/gpu` | GPU cost, looks or input |

`FrameSurface` reports receipts through `onFrameDrawn` and `onPresented`. A DOM source from `/advanced` has `currentPaint()` and `subscribePaint()`. `onFrame` and `textureRef` give no receipt.

A page's content reaches the user in five steps: the browser lays it out, a paint captures it, the renderer uploads that capture, a presenter draws it, and the draw reaches the screen with color. Each step needs its own proof, and a later frame cannot stand in for an earlier one. Only the last step releases the other presenter ([#25](decisions/surface.md#25)), so a warm-up or cube-map draw never does.

Read #24 to #27 and #136 in [the decisions](decisions.md) before you change how a hold moves.

## Where a lesson goes

| Finding | Home |
|---|---|
| Browser behavior and its conditions | [Platform](platform.md), with a script that measures it |
| A general rule of the core | [Conformance suites](../tests/conformance/README.md) and core |
| A binding's lifecycle | A test beside its module |
| A limit on captured HTML | [Authoring](authoring.md), linked to the measurement |
| Scene behavior or tuning | The scene or registry folder, with its tests |
| A constraint on current code | A numbered [decision](decisions.md) |

Change the existing rule before you add another page. An old measurement is not proof for a new browser or revision.
