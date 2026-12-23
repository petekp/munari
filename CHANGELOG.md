# Changelog

## Unreleased

### Added

- With snapDOM, selected text shows its highlight in the scene and while a
  Surface lifts and lands. During a drag the highlight updates at most nine
  times a second. A control in the browser's own look shows no highlight.
- A press on text in the scene places the caret where it lands. Dragging,
  pressing two or three times and holding Shift select text as they do on the
  page. The code loads when a pointer first comes over a Surface.
- A double-click on content in the scene sends `dblclick`. `mousedown`, `mouseup`
  and `click` carry the press count in `detail`, as on the page.
- On `/advanced`, an `ElementRasterizer` can draw the selection. Give the
  function a `loadSelection()` method that loads its drawing code. It then
  receives a fourth argument, `RasterizeOptions`, whose `selection` holds the
  boxes and the text to draw. A plain function works as before.
  `ElementSelection`,
  `SelectedBlock`, `SelectionBox` and `RecoloredText` are its types.
- `/advanced` exports `withFieldText()`. It lays a text field's value out in a
  hidden element and passes that `FieldText` to a callback, so a caller can
  measure text the browser keeps out of reach inside the field.
  `withPrivateElement()` lays out any element the same way, where no script,
  style rule or observer of the page reaches it.
- `createVisualCopy()` returns a copy with `installIn(parent)`. It updates the
  copy `parent` already shows, so use it for a copy you refresh. `attached()`
  stays for a copy something else inserts.

### Changed

- snapDOM capture needs `@zumer/snapdom` 3.11.1 or a later 3.x release.
  Update it together with Munari.
- Dragging a Surface by its text now also selects that text, as the page does.
  To drag without selecting, set `user-select: none` and
  `-webkit-user-select: none` on the content, or call `preventDefault()` on its
  `mousedown`.
- A click relayed from the scene has a `detail` of 1 or more, where it was 0.
  Code that takes 0 for a keyboard click no longer mistakes one for the other.
- A `dblclick` listener on the document hears a double-click in the scene twice:
  from the content, and from the canvas as before. `isRelayed()` on
  `/advanced` picks out the one from the content.

### Fixed

- snapDOM 3.11.1, which a new install already gets, broke two things in 0.8.1.
  A field's absolutely positioned `::before` or `::after` drew twice, so a
  translucent one looked darker. With `isolatedTextInputs`, a Surface that also held a scrolled
  textarea with a placeholder stopped updating after the first letter typed, and
  reported `a clipped placeholder needs a unique id or data-munari-anchor`.
- With snapDOM 3.11.1, a capture no longer holds the text of a field or
  element that `-webkit-text-security` masks. With 3.11.0 and earlier, the
  picture or its SVG did.
- With snapDOM, a scrolled textarea or text field shows its scrolled text in the
  scene, and a field's statically positioned `::before` or `::after` draws.
- On Three.js, a tap right after a slide could be lost on a busy page.
- On an iPhone or iPad, a tap on content in a `Surface` on the page, or in an
  element captured with `useElementCapture`, clicks. Before, it could do
  nothing, because Munari replaced its hidden copy of the content during the
  tap. Munari now updates that copy in place.

## 0.8.1 — 2026-12-22

**A `Surface` mounts again in Firefox 160 and older, which includes the current
extended support release (ESR). A press on content in the scene now moves focus
and counts its click as it does on the page.** No export changed since 0.8.0.

### Added

- With snapDOM, a focused text field, textarea or editable element shows its
  caret in the scene, where the page draws it. The caret blinks without a new
  capture. Its code, about 4 KB gzipped, loads when text first takes focus.

### Fixed

- A `Surface` mounts in Firefox 160 and older. In 0.8.0 it threw `CSSUnitValue
  is not defined` there, and React unmounted the app up to its nearest error
  boundary. Firefox 161 added that class, so later versions were not affected.
- A click that spans the end of a landing counts. The Surface now stays in
  the scene until the press ends. A click sent just after a landing on a
  three.js canvas also reaches the page.
- A press in the scene moves focus when the mouse goes down, as on the page.
  It respects a prevented `pointerdown` or `mousedown`, and pressing a label
  focuses its control.
- A click in the scene no longer runs handlers on a disabled button or
  changes a disabled checkbox.
- On an `ElementSurface` and in element capture, `copyBehind` is `true` from
  the moment the element changes until the scene draws the new copy. It could
  stay `false` while the old copy was on screen, or stay `true` after the new
  one was drawn.
- On a three.js canvas, a material that changes its shader several times in a
  second keeps its last finished look while a new one builds. It could
  disappear for a few frames.
- snapDOM captures leave out content that Munari does not copy, such as an
  iframe or a custom element. Cloning it could run its code again.

## 0.8.0 — 2026-12-20

**An idle `SurfaceCanvas` now draws no frames, and a flat Surface gets the
browser's own caret, selection and hover.** Munari stays
below 1.0, so breaking changes ship in minor versions. The list below gives
the replacement for each breaking change in this release.

### Upgrading from 0.7.x

Removed exports:

- `useSurfaceAnchorRects(names)` and `useSurfacePaintedSize()` are removed.
  Call `useSurfaceAnchorSet(names)`. It returns `{ anchors, paintedSize }`
  from the paint drawn on the mesh. It returns `null` while that paint lacks
  a listed anchor.
- `LoadingFallbackReason` is removed. A `<Loading>` entry's `reason` is now a
  `SurfaceRefusalCode`. Pass it to `formatSurfaceStatusReason()` for a
  sentence.
- On `/gpu`, `GpuViewport` is now `CanvasViewport`, with the same fields.
  Read it with `getCanvasViewport(canvasId)`. `DeformedPoint` is now
  `SurfaceDeformPoint`.
- On `/advanced`, `collectSurfaceAnchors(root, paint, required)` is now
  `surfaceAnchorSet(paint, required)`, and `SurfaceAnchorReceipt` is now
  `SurfaceAnchorSet`. The paint's receipt carries its anchors
  (`DomPaintReceipt.anchors`). `anchorReceiptMatchesDrawn()` is removed. It
  has no replacement, because the set now comes from the drawn paint
  itself.
- `SurfaceNodes.litMap` is removed. Sample `map`, and decode it with
  `decodeSurfaceColor()` where the material works in linear light.

Changed behavior and types:

- `useSurfaceStatus().reason` is a `SurfaceRefusalCode` instead of an
  English sentence. Pass it to `formatSurfaceStatusReason()` for the text.
  Waits are reported separately in `status.waitingFor`, and `copyBehind`
  is new. `SurfaceStatus` is a union on `supported`: when it is `false`,
  `reason` is set and `waitingFor` is `null`. `CaptureStatus` gains
  `copyBehind` and an optional `code`. `/gpu` reports the same
  `SurfaceStatus` through the new `onStatusChange` prop.
- `LoadingWaitReason` gains `'view'` and `LoadingEntryKind` gains
  `'environment'`. Add a case to any exhaustive `switch` over them.
- `/gpu` reports `null` where it reported the presentation `'none'`, in
  `SurfacePresentation`, `onPresentationChange` and `ctx.presentation`.
- A `/gpu` `ctx.deform` callback receives and returns content pixels, with
  the origin at the top left and y down, as `deformSurfaceGeometry` does.
  Delete any conversion from centred, y-up pixels.
- Captures are sampled in their stored sRGB encoding. A material that works
  in linear light decodes its sample with `decodeSurfaceColor()` and returns
  through `premultipliedOutput()`. A stock three.js material given a capture
  as `map` now draws it too bright, so use a node material.
- `Surface.Mesh` and `Surface.Prewarm` blend by default (`alpha="source"`),
  so a Surface shows its root's outline and outer shadow. Pass
  `alpha="opaque"` for a solid slab.
- The root entry's `SurfaceCanvas` draws on demand by default, as `/gpu`
  already did. An animation in R3F's `useFrame` that asks for no frames
  stops. Move it to `useCanvasFrame` and call `state.invalidate()` while it
  moves, or pass `frameloop="always"`.
- `pointerRoute` defaults to `"auto"` on `/gpu` Surfaces and on
  `Surface.Mesh`. While a Surface is flat, on screen and uncovered, the
  browser hit-tests the real element, and scene pointer handlers on its
  mesh do not fire. Pass `pointerRoute="relay"` to keep relaying.
- `pageStyle` on `Surface.HTML` no longer accepts `translate` or
  `willChange`.
- `deformSurfaceGeometry()` returns whether any vertex moved.
- Recompile `*.material.ts` sources with `munari compile` from
  `@petepetrash/munari-cli@0.8.0`. The frame uniform block grows from 256 to
  272 bytes (`paintOrigin`), and `munari check` reports manifests compiled by
  0.7 as stale. `munari check` also fails a material that reads
  `surfaceLayout.$.tex` without mapping the coordinate. Sample with
  `sampleSurface(uv)`, or pass `surfaceTextureUv(uv)` as the coordinate.
- snapDOM capture needs `@zumer/snapdom` 3.10.1 or a later 3.x release.

Changes on `/advanced` and the low-level `/gpu` types:

- `screenToPlane(x, y, viewport, z, out)` takes a `CameraViewport` in place
  of the viewport width, height and camera distance.
- `CrossingState.heldMs` is now `liftStartMs`, and `crossingDrive()` and
  `crossingFrame()` take the frame time (`nowMs`) in place of a step.
- `PixelGridInput.density` and `SurfaceRideStyle.hostTransformOrigin` are
  removed. `CaptureEngine.name` is `'html-in-canvas' | 'snapdom'`.
- `GpuMaterial.getShadowMaskPipeline` is now `shadowMask`.
  `GpuRenderer.render()` takes an `onSubmitted` callback, and `onDispose()`
  returns a function that unsubscribes. `GpuGeometry.deformed` is required,
  beside the new `positionsVersion`.
- `DynamicTextureSlot` is now a union on `kind`, so an interface can no
  longer extend it. A slot without a `kind` is a `'texture-2d'` slot, as
  before.
- Types you implement or build by hand gained required members:
  `GpuRenderer`, `GpuHostStats`, `DomTextureSource`, `DomPaintReceipt` and
  `SurfaceChrome`. The compiler lists the missing ones.

### Added

- `ElementSurface` on `/gpu` draws a copy of an element you render, in its
  place, through a `/gpu` material. By default it hides the element while
  the scene draws the copy. `exclusive={false}` leaves the element
  visible.
- `SurfaceReveal` on `/gpu` shows a section's HTML on the frame its Surfaces
  first draw. Sections on one canvas reveal independently. With
  `keepPrevious`, the content it replaces stays on screen until then.
- `/gpu` Surfaces take `textureRef`, which lends the capture to another
  material, and `drawInScene={false}`, which keeps the capture but draws no
  plane. They also take `renderOrder` and `onStatusChange`, and
  `shadow={{ fadeCssShadow: true }}` fades a lifted card's CSS shadow.
- `/gpu` `segments` takes a count or a list of cut positions for each axis.
- `createDynamicManifestDriver()` takes `'external-texture'` and
  `'video-copy'` slots for video, and a `'surface-texture'` slot that binds
  another Surface's `textureRef`. `importExternalVideoTexture()` is exported.
- A blended, flat `Surface.Mesh` and a `/gpu` Surface draw the root's
  outline and outer `box-shadow` in the scene.
- `getCanvasViewport(canvasId)` reads a canvas's viewport when called, so
  pointer mapping stays correct after the canvas moves. The root and `/gpu`
  entries export it with the mapping functions `screenToPlane`, `planeToScreen`,
  `cameraDistance`, `planeScale`, `carryToPlane` and `texelDemand`.
- `createRestClock()` and `useRestClock(clock)`, on the root and `/gpu`
  entries, stop ambient motion when nobody uses the page. By default the
  motion slows to a stop over 1 s, starting 5 s after the last input.
- `useCanvasFrame` on the root entry runs a frame callback with the canvas's
  frame step as `delta`, capped at 0.1 s.
- `useSurfaceDevicePixelRatio()` on the root and `/gpu` entries reads the device scale a
  Surface captures at, and `useSurfaceCaptureScale()` on the root reads the
  scale its capture was rasterized at.
- `matchDomPose` on `/gpu` poses an object over a Surface's page copy.
- `decodeSurfaceColor`, `encodeSurfaceColor`, `encodedOutput`,
  `premultipliedOutput` and `applyCornerMask` are exported for node
  materials that sample a capture.
- `holdLate` on `<LoadingPending>` and `useLoadingWait()` holds back the
  `late` notice of each enclosing `<Loading>` while this wait is open. Use
  it when the content shows its own `<Loading late>`.
- `formatSurfaceStatusReason()` and the `SurfaceRefusalCode`,
  `SurfaceWaitCode` and `SurfaceStatusCode` types are on the root and `/gpu`
  entries.
  `useSurfaceBrowserRefusal()` on `/gpu` reports a refusal that comes from
  the browser.
- `createVisualCopy(element)` on `/gpu` and `/advanced` makes the inert copy
  that a transition effect draws.
- `/advanced` adds `takeRendererFrames(renderer)`, which stops three's own
  frame loop on a `WebGPURenderer` your app creates. It also adds
  `bakeEnvironment()` and `useBakedEnvironment()` for finish environments.
- `/advanced` also exports the lower-level functions the two bindings are
  built from, for custom renderer integrations.
- `@petepetrash/munari-cli/author` adds `surfaceTextureUv`,
  `surfaceCornerMask`, `applyCornerMask` and `ALPHA_DISCARD_FLOOR`, and
  `/finish-author` adds `finishSurfaceFrame`.
- In development, a Surface that waits on a canvas id no mounted canvas has
  logs a warning.

### Changed

- A `/gpu` canvas redraws on scroll only for draws that read the canvas
  position. Moving a key light redraws only the Surfaces whose draw reads
  it.
- A `/gpu` canvas queues at most two frames of GPU work. A root canvas on
  WebGL 2 holds at most two unfinished frames.
- Live bakes from `useBakedEnvironment` spend at most a third of the GPU's
  time where the page can time GPU work (WebGPU `timestamp-query`, or WebGL
  2's `EXT_disjoint_timer_query_webgl2`). A bake waits while that budget is
  spent, so on a slow GPU the environment updates less often and frames
  keep drawing. Without a timer, live bakes are paced by their rate alone.
  The budget adds 1,227 bytes gzipped to a page that imports
  `useBakedEnvironment`.
- `munari compile` records whether each manifest reads the key light.
- With no file arguments, `munari compile`, `check` and `info` skip the
  `*.material.ts` files that Git ignores. Outside a Git work tree they
  search as before. `node_modules` is always skipped. In a work tree,
  `dist` is now skipped only when Git ignores it.
- `style.css` adds rules for inline page copies, hidden page copies,
  `SurfaceReveal` and pointer focus.
- snapDOM captures draw pseudo-element rules, list markers and auto-height
  inputs as the page does, and strip inline event handlers from the copy so
  they do not run twice.

### Fixed

- A lift waits for a press on Surface content to end, and a press keeps its
  pointer until release.
- Pointer mapping stays correct after a layout shift moves an idle canvas.
- Animations on the root and `/gpu` entries step by the time between drawn
  frames.
- A Surface whose material fails ends its lift and returns to the page
  instead of never landing.
- A removed Surface leaves the canvas before the next paint, and Surfaces
  return to the page when their `SurfaceCanvas` unmounts.
- Overlapping Surfaces that move into the scene together return to the page
  together.
- A text selection inside a Surface survives the move between the page and
  the scene, in both directions.
- Captures line up with the device pixels the page painted, and their
  rounded corners match the page's. Canvases size to whole device pixels.
- `resolution="auto"` captures at the device pixels a slot covers under a
  scaled ancestor.
- On `/gpu`, an `onFrame` that throws costs only its own Surface that
  frame.
- The scroll position holds when a focused Surface returns to the page, and
  Surface content keeps its own `touch-action`.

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

Releases 0.6.0 to 0.6.2 are in [docs/changelog-0.6.md](https://github.com/petekp/munari/blob/v0.8.1/docs/changelog-0.6.md), release 0.5.0 is in [docs/changelog-0.5.md](https://github.com/petekp/munari/blob/v0.8.1/docs/changelog-0.5.md), and releases 0.4.1 and earlier are in [docs/changelog-0.4-and-earlier.md](https://github.com/petekp/munari/blob/v0.8.1/docs/changelog-0.4-and-earlier.md).
