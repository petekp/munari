# Changelog

## 0.7.1 — 2026-11-30

Ships the `0.7.0` release on npm (`@petepetrash/munari@0.7.1` and
`@petepetrash/munari-cli@0.7.1`) after an interrupted publish session
reserved `0.7.0` on the registry. See the `0.7.0` notes below for all
changes.

## 0.7.0 — 2026-11-29

Upgrading from 0.6.x: `<SurfaceCanvas>` now skips software/fallback GPUs cleanly
by default (`softwareRendering="page"`), and manual GPU/capture probes were
replaced by declarative props. Removed `supportsHardwareAcceleration()`,
`useHardwareAcceleration()`, deprecated `supportsSurfaces` /
`useSurfaceSupport` aliases, and curated `detectHtmlInCanvas` exports from
`@petepetrash/munari` and `@petepetrash/munari/gpu` (`detectHtmlInCanvas` stays
on `@petepetrash/munari/advanced`).

### Added

- **`liveFallback?: 'freeze' | 'page'` on `<Surface>`** (`@petepetrash/munari`
  and `@petepetrash/munari/gpu`, default `'freeze'`): keeps `refresh="live"` /
  `live` Surfaces on native page DOM (with zero capture sources allocated) when
  the active capture engine has `honorsSurfaceLive === false` (snapDOM), while
  still animating in Chrome HTML-in-canvas.
- **`softwareRendering?: 'page' | 'allow'` on `<SurfaceCanvas>`**
  (`@petepetrash/munari` and `@petepetrash/munari/gpu`, default `'page'`): probes
  for software/fallback GPUs before booting the renderer — `/gpu` checks WebGPU
  `info.isFallbackAdapter` before downloading `gpuEngine`, and Three checks both
  `info.isFallbackAdapter` and WebGL 2 `failIfMajorPerformanceCaveat: true`
  without triggering uncaught `reportError`. Pass `softwareRendering="allow"`
  where software CI runners (e.g. SwiftShader) should render.
- **`captureEngine()` on `@petepetrash/munari/gpu`**: exported directly on the
  zero-Three entry alongside `SurfaceLiveFallback` and
  `SurfaceSoftwareRendering` types.

### Fixed

- **Degraded `/gpu` `<SurfaceCanvas>` capture-source teardown**: when
  `<SurfaceCanvas>` degrades (software GPU skipped, WebGPU unavailable, or fatal
  device loss), `GpuHost` notifies `useSurfaceResidency` so child `<Surface>`
  components immediately tear down any active `DomTextureSource` instances
  instead of keeping capture canvases in the DOM.

### Changed

- Updated `apps/lab`, `instruments/`, `README.md`, `llms.txt`, `AGENT_PROMPT`,
  `SKILL.md`, `docs/decisions/capture.md`, `docs/capture-engines.md`,
  `docs/native-fallback.md`, `docs/observing-a-surface.md`, and
  `docs/testing-and-troubleshooting.md` for `softwareRendering` and
  `liveFallback`.
- Re-baselined payload budgets in `instruments/payload/budgets.json` for
  `gpuSurface`, `lazyCanvas`, and `surface`.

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

Release 0.5.0 is in [docs/changelog-0.5.md](https://github.com/petekp/munari/blob/main/docs/changelog-0.5.md); releases 0.4.1 and earlier are in [docs/changelog-0.4-and-earlier.md](https://github.com/petekp/munari/blob/main/docs/changelog-0.4-and-earlier.md).