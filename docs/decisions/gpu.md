# Decisions: the /gpu runtime

Rules for `@petepetrash/munari/gpu`: Material Manifests, the `munari` CLI, video slots and stacking. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="84"></a>

## #84 — `@petepetrash/munari/gpu` draws with WebGPU and needs no three.js

Pages with no Three.js scene import `@petepetrash/munari/gpu`. It runs on `@munari/core` and never imports `three`, `@react-three/fiber` or `@zumer/snapdom` (`tests/boundary.test.ts`). The engine, finishes, softbox tables and native pointer route load on demand, and a Surface that is not asked into the scene allocates no capture or GPU source. `gate:payload` holds the sizes.

Material authors write TypeGPU `*.material.ts` modules. `munari compile` turns each into a `*.material.gen.ts` manifest ahead of time, with static WGSL and uniform packers, so an app ships no TypeGPU runtime. `munari check` finds a manifest that is out of date.

### Crossing

A lift first warms up with draws that write no color, while the live content stays on the page and the scene draws a copy. Once the copy is current (#65) and the materials are ready, the Surface turns to `gl`. The page lets go after a color draw reaches the screen. The live node then moves with `moveBefore` where the browser has it, and the hover and press looks are carried over without a synthetic click.

The copy that feeds a lift takes the scene's body, so a finish's body color is `transparent` in it while the page still holds. With the page color there, each finish card drew the flat body under its lit one for 2 frames of every lift.

A Surface keeps its last usable material and texture together while a replacement loads. If the replacement changes who paints the card body, the Surface waits for the matching capture. A failed or superseded build leaves the shown material in use. A shared material handle also shares its uniforms and is released with its last user. Use one manifest driver to make separate handles.

### Content that stays on the page

An exclusive Surface keeps iframes, objects, embeds, audio, custom elements and open shadow roots on the page, because a copy cannot hold their documents or state.

On the native engine, a video with a decoded frame, playing or paused, crosses with an image of its current frame, encoded and decoded before the canvas uses it. The player moves once the scene draws. A video stays on the page when it has native controls, showing text tracks, encrypted media or frames the page cannot read, or when the browser cannot move it without losing state.

### Status

`onStatusChange` reports the destination, the current presentation and the reason a requested scene is waiting or refused (#117). The [fallback guide](../native-fallback.md) lists the codes.

### Filtering and device loss

`/gpu` linear mipmapped sampling shares `TEXTURE_ANISOTROPY = 8` (`packages/core/src/paint/lodTier.ts`) with Three.js so steeply tilted cards stay sharp with no measurable GPU cost on a single card (M2, Chrome 159, 2026-12-29). On `device.lost`, `SurfaceCanvas` calls `.dispose()` on the ended renderer before recovering so its `onDispose` hooks run.

`gate:gpu`, `gate:gpu-film` and `gate:gpu-flight-handoff` check the runtime.

<a id="85"></a>

## #85 — A `/gpu` material samples video through a slot

`createDynamicManifestDriver(manifest, slots, options?)` takes two kinds of video slot, for an `HTMLVideoElement` or a `VideoFrame`. They are separate kinds, and not one kind with a flag, because the WGSL type differs. Layout and pipeline keys follow the kind.

`external-texture` binds `texture_external`, read with `textureSampleBaseClampToEdge()`, with no copy. A `GPUExternalTexture` expires at the end of the task that imported it, even on a paused video. So the slot imports on every draw, in the task that submits it. It rebuilds the bind group only when the import returns another object.

`video-copy` binds `texture_2d<f32>`, read with `textureSampleLevel()`. It copies each new frame once into a texture the slot owns, and keeps the last copied picture when a source stops being ready or a copy fails. An element without `requestVideoFrameCallback` is copied on every draw. Two materials that read one video each copy it.

Use `video-copy` when a shader samples the frame more than once per pixel. Each extra 1920×1080 tap cost 0.77–0.83 ms through `texture_external` and 0.060–0.063 ms through a copy, and copying a 600×396 frame cost about 0.18 ms (Chrome 159, M2). With nearest filtering at the clip's own size, the two match within 1/255.

A slot with no usable frame draws `options.fallback`, or a transparent stand-in. The fallback must itself have a video slot and match the primary manifest on `needsBackdrop`, `sampleViewFormat` and vertex attributes, because those are read before the draw picks a pipeline. An offscreen pass on the same renderer calls `importExternalVideoTexture` in the task that submits it.

The video code loads with `import()` when a material with a video slot is created, and the material's `ready` waits for it. The chunk imports only `slotBinding.ts`: importing `externalTexture.ts` from it moved shared code out of the entry chunk and added 521 B to every page. A static import fails `tests/boundary.test.ts` and `gate:payload`.

`videoCopy.test.ts` and `dynamicTextures.test.ts` check the slots. `instruments/gpu-external-video`, `gpu-video-import-cadence` and `gpu-video-first-frame` measure them by hand.

<a id="102"></a>

## #102 — A `/gpu` Surface stacks by `renderOrder`

`<Surface renderOrder>` takes a number, default `0`. As in three.js, a higher value draws later, on top. The renderer sorts each pass by `renderOrder`, then layer, then depth with the farther first, then registration order. A shadow is on layer `-1` and a card on layer `0`, so at one `renderOrder` every shadow draws before every card and never paints over a neighbor. A non-finite value counts as `0`.

Pointer input follows the same order, because `/gpu` hit testing replays the submitted draws (#33).

- A Surface whose material samples the backdrop, such as glass, draws in a second pass, so no `renderOrder` lifts a first-pass Surface above it.
- The depth is that of each Surface's center, and the later draw lies on top as a whole (#150). A Surface that rises past another by its own `z` therefore changes places with it in one frame. Set `renderOrder` when an app wants another order: it outranks the center's depth.
- A Surface that leaves the scene and returns registers again, at the end of its ties. Breaking ties by DOM order was set aside, because nested Surfaces and detached hosts have no clear rank and ranking costs every frame.

`SurfaceRenderOrder.test.tsx`, `webgpuDraws.test.ts` and `surfaceShadow.test.ts` check this.

<a id="150"></a>

## #150 — On `/gpu`, depth decides inside a Surface, draw order between them

A material that writes depth hides the far side of its own folded or curled card. It never hides another Surface. A Surface drawn later lies on top wherever its vertices stand, and #102 gives the order. Two Surfaces whose materials write depth therefore no longer cut through each other.

Three.js cards stack the same way by default, because they are transparent and write no depth. An app that wants two shapes to pass through each other draws them in one Three.js scene, as opaque meshes.

- A finish writes depth while its body has a color. With `color: null` the capture supplies the body and can leave pixels partly clear. Depth written there would hide the rest of the same card. Glass with a color writes depth too. A folded glass card therefore shows one layer of itself, or both where the farther one drew first (#80).
- Each Surface that follows one which wrote depth draws in a nearer slice of the depth range (`setViewport`). A frame in which no draw writes depth keeps one range and sets no viewport. A card's own edge light shares its card's slice, so a fold hides it too.
- The vertices of a bent card are spread over the whole of its slice. The camera's near plane stands 1 px from the eye, so without this one slice of 100 could tell a card's layers apart only in steps of 5.5 px (calculated). Three kinds of card keep the camera's own depth within their slice: one whose material moves its vertices, because its bounds are unknown, one that reaches outside the camera's range, and one with a hand-written `GpuMaterial` that packs its own frame data.
- No pass reads another pass's depth, so none is stored.

One depth range for the whole canvas was the rule before. A finish then wrote no depth, because it would have hidden 57 % of a menu drawn over a tilted card (M2, 2026-12-26). So a folded card showed its hidden side over its front. Clearing the depth between cards was rejected, because WebGPU clears it only at the start of a pass, and a pass for each card costs a load and a store of the canvas.

### Edges in a solid frame

In a frame with four samples per pixel (#148), the samples cut a card's straight edges, and the shader no longer fades them too. A faded edge writes depth for a pixel it covers only in part, and a fold then shows dashes of what lies behind it. The shader learns which frame it is in from the WGSL constant `solidFrame`, which the runtime sets where the shader declares it. A finish with a color on a card with a margin, for `bleed` or a CSS shadow, draws only the cells of its mesh inside the box, so the samples cut it too. The CSS shadow or outline beside it is a draw of its own, and it fills the samples the card leaves. Two kinds of material keep the fade and the whole mesh on such a card: a custom one, which may paint in the margin, and a finish with `color: null`, which writes no depth and would show the shadow through its edge.

Two places still fade, and a pixel covered in part there still writes depth. One is a rounded corner. The other is every edge in a frame with one sample per pixel, which is what a turned card draws until its four-sample pipelines are built. A fold along either can show a line, at most a pixel wide, of what lies behind the card. Near the end of a corner's arc the samples and the fade both thin the same pixels. No notch showed there beside three.js on a card turned 5° and tilted 24°, at device scales 1 and 2 (M2, 2026-12-27).

`webgpuDraws.test.ts`, `surfacePlane.test.ts`, `frameUniforms.test.ts`, `finishLookup.test.ts` and `probe:api-native-pointer` check this.

<a id="154"></a>

## #154 — Direct media capture on `/gpu`

When a `/gpu` Surface holds a single plain `<img>` or `<video>` (no sibling elements, no non-whitespace text, and only computed CSS properties accepted by `directMediaStyle.ts`), `/gpu` loads `surfaceDirectMedia.ts` lazily and draws it straight into a premultiplied 2D backing store. It runs **only where nothing else can capture the content**: an `<img>` when no capture engine is available (`!captureAvailable()`), and a `<video>` when no capture engine is available, the installed engine is not native, or the browser lacks `moveBefore`. With snapDOM installed, an `<img>` keeps `snapdom`. With native HTML-in-canvas and `moveBefore`, the native path stays authoritative. `SurfaceStatus.engine` reports `'direct-media'`.

- **Lazy loading and engine-first gate:** `gpuEngine` imports only `directMediaCandidate.ts`, which checks the capture engine and single-media child structure without touching `getComputedStyle`. Style rules, box measuring, the 2D painter, and the loader sit behind `lazyModule(() => import('./surfaceDirectMedia'))`, so pages without eligible media download none of them; eligible Surfaces wait as `'preparing'` until the chunk arrives.
- **Why `<canvas>` is refused:** A WebGL `<canvas>` created without `preserveDrawingBuffer: true` clears after compositing and reads back blank outside the frame that drew it, and probing with `getContext()` poisons virgin canvases by fixing their context type.
- **Input and accessibility:** `<img>` moves into `captureRoot` parked via `parkFrame`/`parkAway` and uses standard `reparentLiveDom`/`watchScenePress`/`setSurfaceHeld` (skipping `installLiftingSnapshot`), matching `snapdom` clicks, parent handlers, cursor, and `alt` text. `<video>` stays in `pageEl` with `opacity: 0.0001`, `pointerEvents: 'none'`, and `data-munari-held` (no `inert`, no `aria-hidden`), while `liveNode` carries `HELD_HIT_ATTRIBUTE` (`data-munari-held-hit`, exported from `parking.ts` so initial bundles never pull `forwardEvents.ts`). `deepestElementAt` temporarily opens `pointer-events: auto` on `liveNode` for one hit test and restores `style` synchronously. Repeated syncs for the same video nodes leave the held style in place.
- **Style allowlist and placement:** `directMediaStyle.ts` compares computed styles against cached closed-shadow UA `<div>`/`<img>`/`<video>` baselines per `Document`, refusing `image-rendering: crisp-edges` / `-webkit-optimize-contrast`, `corner-shape` outside `''`/`'round'`/`'superellipse(1)'`, `object-view-box`, and any un-reproduced property. `measureMediaBoxInRoot` keeps small and inline media at their own layout box; `computeObjectFitPlacement` parses linear `calc()` and 4-token edge offsets and returns `null` for unsupported expressions. `drawDirectMediaFrame` uses `imageSmoothingQuality = 'high'` when downscaling and `'low'` when upscaling or 1:1.
- **Watchers:** `directMediaWatch.ts` observes all ancestor attributes (`attributeOldValue: true`), filters through `withoutRestoredWrites`, ignores `data-munari-*`/`HELD_HIT_ATTRIBUTE`, and skips non-inherited no-effect ancestor `style` props. Discrete non-`style` ancestor attributes (`class`, `data-theme`, `dir`) run immediately on the microtask and cancel any pending style timer; effective inline ancestor `style` writes run a leading check when quiet and throttle continuous writes to 250 ms with a trailing check once writes pause.
- **Safety and idle-zero:** `onStatusChange`/`onContentChange` guard against synchronous firing before `dmSource` is assigned. A 1×1 `getImageData` probe rejects tainted media (`unsupported-content` / `video-cross-origin`). `<video>` schedules `requestVideoFrameCallback` only while playing in scene and drops to `0` renders after `pause()`.
- **Limits:** An animated GIF or animated SVG plays on the page and stands still in the scene (matching snapDOM on `main`, whereas without a capture engine `main` leaves it on the page where it keeps playing). A paused video draws ~5/255 darker in the scene than on the page, matching Chrome's native path on `main`.
- **Measured lines (M2 Chrome 159, 2026-12-28):**
  - Pixel parity (`CanvasDrawElement` off, DPR 2): all `img` fit/border/box cases, `1800×1200 → 300×200`, and `120×80 → 300×200` match at `maxDiff = 0` (`cover r=16`: interior `0`, `106 px` outer-corner AA); `fixture/gpu/direct-*` handoffs: 12/12 at `0 px`.
  - Ancestor `--accent` watcher cost (10 Surfaces, 90 frames): `static` `0.002 ms` (`0 gcs/f`), `transform` `0.599 ms` (`0.9 ms` p95, `71 gcs/f`), `--accent` `0.678 ms` (`0.6 ms` p50, `1.0 ms` p95, `38.3 gcs/f`) vs `10-page-only` (`--accent` `0.437 ms`, `35 gcs/f` from pre-existing `surfacePageSlotDeviceGrid.ts`) and `0-cards` (`0.027 ms`, `0 gcs/f`); direct-media adds `+0.241 ms/frame` and `~3.3 gcs/f` (`~0.56` throttled `isDirectMediaStyleAllowed` checks/frame).
  - Playing 1080p video frame cost (`1920×1080 → 960×540` DPR 2, 76 frames): `direct-media` `1.212 ms` draw (`1.9 ms` p95) + `0.053 ms` upload = `1.265 ms/frame` combined vs native `html-in-canvas` `0.017 ms` draw + `0.066 ms` upload = `0.083 ms/frame` combined (145 native uploads across 76 paints).
  - Node 24.24.0 `gate:payload` delta vs `7caf405a0`: `dynamicDriver` `+1257/+9464 B`, `dynamicVideo` `+1260/+9458 B`, `elementSurface` `+1342/+9592 B`, `gpuSurface` `+1349/+9480 B` (loaded/deferred; non-`/gpu` max `+55/+10 B`). `gpuEngine.js` statically reaches only `directMediaCandidate.js` and `surfaceDirectMediaSlot.js`; `surfaceDirectMedia.js` loads via `lazyModule`.

`mediaFit.test.ts`, `forwardEvents.test.ts`, `directMediaDetect.test.ts`, `directMediaSource.test.ts` and `probe:gpu-direct-media` check this.
