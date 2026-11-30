# Changelog

## 0.6.2 — 2026-11-29

### Added

- **Compositor-locked scroll window (`320px` overscan)**: wrapping scrolling page content in
  `<SurfaceCanvas>` now anchors the backing canvas in document flow with `translate3d(...)` and
  hysteresis re-anchoring (`320px` default overscan), batched `getBoundingClientRect()` reads, and
  offscreen pose culling, eliminating compositor scroll lag and tearing.
- **Built-in asymmetric viewport-proximity residency (`640px` wake / `960px` evict)**:
  `<Surface>` on `@petepetrash/munari/gpu` now tracks viewport proximity per `GpuHost`, pre-warming
  surfaces `640px` before entry and keeping a `320px` eviction deadband (`960px`) so scrolling
  grids hold bounded GPU allocations with zero pop-in and zero reversal thrash.
- **Hardware-acceleration detection**: exported `supportsHardwareAcceleration()` and SSR-safe
  `useHardwareAcceleration()` from both `@petepetrash/munari` and `@petepetrash/munari/gpu`
  (checking `webgl2` / `webgl` with `{ failIfMajorPerformanceCaveat: true }` and immediately
  releasing the temporary context) so apps can skip GPU effects on software renderers.
- **Chrome scroll-sync gate (`gate:gpu-scroll-sync`)**: verifies bounded initial active sources,
  zero bare-DOM pop-in frames, zero `-240px -> +240px` reversal allocation transitions, and `0px`
  mid-scroll lag against DOM stripes alongside a `fixed`-mode deliberate fault.

### Changed

- Updated `AGENT_PROMPT`, `README.md`, `llms.txt`, and `SKILL.md` guidance to wrap scrolling
  content in `<SurfaceCanvas>`, rely on Munari's built-in proximity residency instead of manual
  `IntersectionObserver` wrappers, and use real Munari effects rather than CSS simulacra.

## 0.6.1 — 2026-11-29

### Added

- **`target?: PageTarget` and `pointerRoute?: 'relay' | 'auto'` on `@petepetrash/munari/gpu`**:
  retained `PageTarget` slots across column/layout moves without remounting DOM or losing
  input focus, plus lazy pointer routing parity with the Three.js `Surface`.
- **`useCaptureSupport` on `@petepetrash/munari/gpu`**: exported directly on the zero-Three
  WebGPU entry.
- **Lazy deformed silhouette cast shadows (`deformsVertices`)**: compiler emits
  `deformsVertices` metadata and `surfaceShadow` lazily loads `r8unorm` deformed
  silhouette shadows with zero idle GPU allocations.
- **Clean-room consumer smoke gate (`gate:consumer`, `gate:consumer:pack`) and Node 22 CI**:
  verifies packed tarballs across Vite + React 19 + `<StrictMode>`, pure-Node SSR
  (`renderToString`), Chrome `hydrateRoot`, strict `pnpm` / nested `node_modules`,
  `skipLibCheck: false` with `@webgpu/types`, Three.js coexistence, and snapDOM fallback.

### Fixed

- **Pure-Node SSR, `hydrateRoot`, and Commit-1 portal ref parity (`useCaptureRoot`)**:
  replaced eager `document.createElement` state initialization on `@petepetrash/munari/gpu`
  (`Surface`, `useGpuDomTexture`), `SurfaceCanvas`, and `pageTarget` so SSR renders with
  zero DOM globals and zero recoverable hydration errors while keeping initial client
  non-exclusive portal refs synchronous on Commit 1.
- **Write-free two-stage crossing & `:hover`/`:active` parity**: removed `flushSync` and
  eager capture allocations on `/gpu` `Surface` with page-resident lifting snapshots,
  symmetric page-to-capture hover/active twin mirroring across `/gpu` and Three.js
  `Surface`, and zero flicker/bounce during drag liftoff.
- **Strict `pnpm` & `skipLibCheck: false` package compatibility**: fallback resolution for
  `typegpu` relative to `import.meta.url` in `@petepetrash/munari-cli` (`engines.node >= 22.18`),
  WebGPU string-literal manifest unions (`ManifestAddressMode`, `ManifestVertexFormat`,
  `ManifestCullMode`) without pulling `@types/three`, zero-Three type imports in
  `registry/finishes`, and `noUncheckedIndexedAccess` guards in `registry/glass/glassSdf.tsx`.

## 0.6.0 — 2026-11-28

Upgrading from 0.5.x: `three`, `@react-three/fiber`, and `@types/three` are now
optional peer dependencies when you only import `@petepetrash/munari/gpu`. On the
Three.js entry, a visible scene mesh in front of a Surface now takes the pointer,
so a click on a prop no longer reaches the HTML behind it — give a passive prop
(such as a shadow plane) a no-op `raycast`.

### Added

- **`@petepetrash/munari/gpu`**: zero-Three, zero-TypeGPU WebGPU runtime entry
  (`SurfaceCanvas`, `Surface`, `createManifestDriver`, `createDynamicManifestDriver`,
  `useGpuDomTexture`, `unlitSurfaceManifest`, `createSurfaceLight`, `loadLtcTable`,
  `stepGpuFrame`, `settleGpuFrames`, `getGpuHostStats`, `simulateGpuDeviceLoss`),
  shipping in ~73 kB gzip loaded (~15 kB React-external).
- **`@petepetrash/munari-cli`**: publishable CLI (`munari init/list/add/compile/check/info`)
  and ahead-of-time TypeGPU-to-WGSL compiler (`@petepetrash/munari-cli/author`,
  `/finish-author`) producing standalone `*.material.gen.ts` manifests and
  vendoring 14 starter shaders (`veil-band`, `selection-bead`, `suck-copy`,
  `flight-card`, `fisheye-lens`, `foil`, `vignette`, `bleed-glow`,
  `tilt-shadow`, `glass-refract`, `lacquer-ltc`, and physical finishes).
- **`refresh`, `refreshKey`, and `bleed` on `/gpu` `Surface`**: `refresh="auto"`
  (default) repaints on input, layout, and DOM mutations; `refresh="manual"` +
  `refreshKey` support explicit transitions; `bleed` expands the WebGPU quad apron
  beyond `[0, 1]` UV for halos and subpixel DOM edge coverage.
- **`<Loading>` & `LoadingPending` on the Three.js entry**: reports when a
  scene's Surfaces and `SurfaceCanvas` pipelines have finished building.
- **`quality` on `SurfaceCanvas`** draws fewer pixels for a faster frame:
  `"high"` (the default, the native pixel ratio), `"medium"` (0.75 of it),
  `"low"` (0.5 of it), or `{ renderScale }`. The canvas never draws below one
  pixel per CSS pixel unless the screen has fewer. Changing it resizes the
  canvas without remounting, and `'auto'` captures follow the new ratio.
- `finish` on `Surface`, `Surface.Root`, `SceneSurface` and
  `SceneSurface.Root` gives the Surface's mesh a lit physical material: a
  body color, roughness, metalness, and optional coat, sheen, anisotropy,
  thin film, scatter, surface relief and crackle layers. A finish is plain
  data, so page code builds it before any canvas mounts. Adding or removing a
  layer rebuilds that Surface's material; changing a value does not.
- `lighting` on `SurfaceCanvas` sets the key light, rim light and
  environment that light every finish on the canvas. The default,
  `"studio"`, has a point key. These lights light finishes only, so your
  scene's own lights and materials are unaffected. Under `"none"` the canvas
  adds no lights, and finishes are lit by your scene's own lights.
- `createSurfaceLight()` returns a handle that moves the key light without a
  React render, from code with `set()` or by following the pointer.
- A finish with a `color` sets `--munari-body` on the page copy and
  `transparent` in the capture. Content that styles its background with
  `var(--munari-body)` shows the color on the page and the lit body in the
  scene.
- A `transmission` layer on a finish makes it glass. The Surface shows what
  the canvas drew behind it, bent by its edges and tinted by its `color`.
  `roughness` frosts it and `dispersion` splits it by color.
- `registry/finishes` holds 21 finish presets, including four glass
  presets, and a suggested text color for each, to copy into a project.

### Breaking

- `Surface.LitMaterial`, `SceneSurface.LitMaterial` and
  `SurfaceLitMaterialProps` are removed. Give the Surface a `finish` instead.
  `finish={{ color: null }}` lights the whole capture as `LitMaterial` did.
  To light it with your scene's own lights, as `LitMaterial` was, pass
  `lighting="none"` to the `SurfaceCanvas`.
- In your own R3F `Canvas`, outside a `SurfaceCanvas`, `Surface.Mesh`,
  `Surface.Prewarm` and `Surface.Anchor` now suspend
  the first time they render, while Munari loads its scene code. Wrap that
  `Canvas` in a `Suspense` boundary. A failed load reaches the nearest error
  boundary. Inside a `SurfaceCanvas`, nothing changes.
- A Surface no longer hears the pointer where a nearer visible mesh that is
  not a Surface covers it. This applies with `pointerMode="scene"` and
  `pointerMode="surfaces"`, and on the native route with
  `pointerRoute="auto"`. On the native route the binding checks the pointer
  each frame and on every move and press, and parks the lifted canvas before
  the press so the browser's click goes to the scene. A touch or pen tap with
  no move before it goes to the scene too, and its click is dropped. Only
  meshes on the R3F raycaster's layers block. Hidden meshes, hits on a
  material or material group with `visible: false`, the Surface's own
  descendants, exactly coplanar meshes, meshes with a no-op `raycast`, and
  `Points`, `Line` and `Sprite` objects never block (decisions.md #78). A
  transparent mesh still blocks. The R3F handlers that stopped propagation are
  no longer needed to block.
- While the pointer is over a Surface, the scene is raycast out to the
  Surface's distance once per pointer event. It is also raycast once per
  frame in `pointerMode="surfaces"`, on the native route, and for a Surface
  that deforms. In review notes the 36,864-triangle teapot costs 4.3 to 5.3
  ms per raycast, an estimated 9 to 11 ms per frame while the pointer moves. A heavy mesh
  that never needs to block can take a no-op `raycast`.

### Documentation

- The page layouts guide describes which meshes block a Surface and how a
  prop opts out.
- The authoring rules say that `window` pointer listeners need
  `capture: true` to hear the browser's own events while the canvas is armed.

## 0.5.0 — 2026-11-23

Upgrading from 0.4.x: a `Surface.Mesh` no longer freezes the canvas on its
first draw. If you use snapDOM, install `@zumer/snapdom` ^3.8.2. On snapDOM a
Surface now ignores `live`; call `useSurfaceRefresh()` to send a change to
the scene. `supportsSurfaces` and `useSurfaceSupport` are renamed
`supportsCapture` and `useCaptureSupport`, and the old names still work in
this release.

### Breaking

- `@zumer/snapdom` is now `^3.8.2` (was `^3.3.3`), both as the optional peer
  dependency and in the lockfile. The `snapdomDefault` entry grows from 96.2
  to 124.2 kB gzip. Clipped
  input-region captures read the wrapper's `zoom: initial` that 3.8.2 writes
  on pages that do not lay out on the device grid.
- On snapDOM, a Surface ignores `live`. Its content holds still while the
  scene has it, as content without `live` does, and `useFreezeSurface()`
  turns true. HTML-in-canvas still follows a live Surface every frame.
  `useElementCapture` and `CaptureContent` keep `live` on both engines. Call
  the `useSurfaceRefresh()` function when a change must reach the scene on
  snapDOM. The new `CaptureEngine.honorsSurfaceLive` field says which engines
  follow a live Surface, and a custom engine must set it.
- `SurfaceAnchorBox` no longer has `width` and `height`. They were
  the box's share of the source size, which is a local size only on a 1×1
  plane, and during a resize they used the current source size against an
  older painted frame. On the default plane, use `uv.uMax - uv.uMin` and
  `uv.vMax - uv.vMin`. For a size in CSS pixels, use `cssWidth` and
  `cssHeight`.
- `CaptureFrame.anchors` can be `null`, which means the anchors could
  not be matched to the captured snapshot. An empty map still means the
  snapshot has no named anchors. No engine publishes `null` yet, but code that
  reads `frame.anchors` must now handle it.
- `detectHtmlInCanvas()` reports `texElementSubImage2D` instead of
  `texElementImage2D`. Chrome 158 has only the 5-argument
  `texElementSubImage2D`, so the old field was always `false` there. Munari's
  capture path uses neither.
- `@petepetrash/munari/advanced` replaces `passIsWarmUp`, `passPresentsDirectly`
  and `passNeedsHostTail` with `presentationRoute(pass, hasHost)`, which
  returns `'empty'`, `'warm-up'`, `'color-off'`, `'now'`, `'tail'` or
  `'no-host'`. `SurfacePassEvidence` gains a `drawable` field.
- `@petepetrash/munari/advanced` retires six helpers that nothing called
  (`hostTailPresents`, `poseMatrix3d`, `posePoint`, `projectSurfaceAnchor`,
  `stampSurfaceAnchors` and `planeToScreen`) and the types `SurfaceHostTail`,
  `SurfaceAnchorProjection` and `PosePoint`. They have no replacement export.
  `Surface.Anchor`, `useSurfaceAnchorBox` and `useSurfaceAnchorRects` in the
  root entry cover anchoring content to a Surface.

### Added

- `useCaptureTransition` runs an app update behind a capture of the content it
  changes. `start(target, update, options)` waits until an effect has drawn the
  outgoing capture on screen, then runs the update. Each update runs once, in
  request order. With no effect connected, under reduced motion, or for a target
  outside the document, it runs at once. Every wait is bounded at 1 s.
  `CaptureTransition` is exported.
- `@petepetrash/munari/advanced` exports `useCaptureTransitionEffect`, the canvas
  side of a capture transition, with `CaptureTransitionEffect`,
  `CaptureTransitionRun`, `CaptureTransitionSnapshot`, `CaptureTransitionSide`,
  `CaptureTransitionControls` and `CaptureTransitionRequest`. It is provisional:
  its shape may change in any release. In development it warns once when its
  canvas does not render with `WebGPURenderer`. Under another renderer every
  transition waits 1 s and then applies its update with no effect.
- `supportsCapture()` and `useCaptureSupport()` are the new names of the
  capability check. It asks whether an installed capture engine can run in
  this browser, which the old names did not say.
- `useSurfaceRefresh()` returns a function that requests fresh captures from
  the enclosing Surface, or from a given handle. Call it when content changes
  in a way the capture engine cannot see, such as drawing on a `<canvas>`.
- `Surface.Prewarm` builds pipelines for presenters that mount later, so
  their first draw waits for nothing. It takes meshes that wear those
  presenters' materials, the `alpha` they use, and an `onReady` callback.
  `SurfacePrewarmProps` is exported.
- `enableSnapdomCapture` accepts `isolatedTextInputs`, a selector for text
  fields whose edits change only pixels inside their own border box. snapDOM
  then replaces just that field's region in the cached capture when its value
  changes. The capture engines guide lists the rules such a field must follow.
- `@petepetrash/munari/advanced` exports `useSurfaceOutput(targets)` and
  `SurfaceOutputHandlers`. A compositor that draws Surfaces into render targets
  attaches the handlers to its final mesh, so the page HTML stays until that
  draw reaches the screen. A draw whose material triggers a nested shadow or
  blur render counts; primitives drawn by the nested render do not.
- `@petepetrash/munari/advanced` exports `restoreScroll(element, top, left)`.
  It sets scroll offsets whose `scroll` event a capture does not take as user
  input or as a reason to capture.
- `@petepetrash/munari/advanced` exports `releasedSample(sample)`, which
  returns a pointer sample with no buttons pressed. It also exports
  `listenForRepaintSignals`, `captureContext`, `captureMemoryChosen`,
  `hasRunningMotion` and the `PresentationRoute` type.
- `@petepetrash/munari` narrows `useSurfaceStatus` to return `SurfaceStatus`
  directly and exports referenced component prop, return, and callback types
  (`CaptureContentProps`, `SurfaceLitMaterialProps`, `SurfaceChromeState`,
  `FocusSceneProps`, `FocusGroupProps`, `Viewport`, `Dir`, `SurfacePartId`,
  and `PointerRouteRequest`).
- The page layouts guide explains that a mesh in front of a Surface does not
  block the pointer by default, and shows the handlers that stop propagation
  on the relay route.

### Deprecated

- `supportsSurfaces` and `useSurfaceSupport` remain as aliases of
  `supportsCapture` and `useCaptureSupport`. They will be removed in the next
  minor release.

### Fixed

- A `Surface.Mesh`, or a `FrameSurface` given a `presentation` requirement,
  no longer freezes the canvas on its first draw. three built each missing
  render pipeline at the draw with a blocking call. With shaders that no
  browser cache held, every frame froze for 183-250 ms, as on Genie's first
  flight. Such a presenter now builds its pipelines asynchronously and first
  draws once they are ready. Until then the content stays where it was. A
  `FrameSurface` without a requirement still draws at once.
- `SurfaceCanvas` builds three's mipmap pass for both texture formats while
  the renderer starts. It used to be built at a Surface's first mipmapped
  upload, which froze the canvas for 85-114 ms.
- Chrome 155 to 157 no longer crash the tab when a Surface sits inside an
  absolutely positioned element with `container-type` and a font face loads
  in the same task. Capture canvases now move with an insert, not
  `moveBefore`, which triggered the crash.
- With snapDOM capture, a text field could show no text after typing a
  character from a font file the page had loaded but no earlier capture had
  used, such as "ł" in a Latin Extended subset. The field stayed blank until
  the next capture. A capture that uses such a font file now first decodes a
  small image carrying it, once per font face per page.
- With snapDOM capture, content whose only text is in form fields embeds the
  fonts those fields use. It used to draw the fields in a fallback font.
- The package now ships one module per source module, so an app that imports
  only some exports bundles only the modules they reach. An app importing
  only `encodedOutput` shrinks from 224.7 to 129.8 kB gzip. The minimal
  `<Surface>` app is unchanged at about 533 kB.
- `@petepetrash/munari/snapdom` loads the input-region rasterizer the first
  time `isolatedTextInputs` content is captured, rather than with the entry.
  `enableSnapdomCapture` is still synchronous.
- A scrolled container inside captured content now keeps its scroll
  position. `useElementCapture` and the copy a Surface captures while its
  content is on the page both showed the container scrolled to the top.
- A Surface shown again by `<Activity>` captures its page copy again. It
  used to capture nothing until its content changed.
- Under StrictMode, a Surface's page copy keeps the scroll offsets its
  content had at mount. StrictMode's second mount used to reset them to 0.
- A canvas that switches from `pointerMode="surfaces"` back to the scene
  receives pointer input again.
- Input forwarded to a Surface in the scene skips disabled controls. Focus no
  longer lands on a disabled field, and a forwarded `<select>` change skips
  disabled options.
- WebGPU no longer logs "CopyExternalImageToTexture(): Browser fails
  extracting valid resource from external image" when a Surface first
  appears. The capture texture copies nothing until the first paint.
- Every development warning now uses one rule: Vite's `import.meta.env.DEV`
  when it is set, otherwise a `NODE_ENV` of `development` or `test`. The
  `SurfaceCanvas` warnings and the preparation-wait warning used to read only
  the Vite flag, so they stayed silent under Node.
- The package reads `process.env.NODE_ENV` as written, so webpack, Next and
  Vite substitute their own value. Development warnings now print in their
  development builds and stay silent in production builds.
- In development, a `Surface.Mesh` outside the camera view no longer logs
  that it is still waiting for a usable source frame and preparation draw.
  A hidden mesh or a mesh with no source still logs it.

Releases 0.4.1 and earlier are in [docs/changelog-0.4-and-earlier.md](https://github.com/petekp/munari/blob/main/docs/changelog-0.4-and-earlier.md).