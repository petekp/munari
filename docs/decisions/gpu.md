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
- A later draw that is strictly farther than one that wrote depth still fails the depth test. The built-in unlit and finish materials write none.
- A Surface that leaves the scene and returns registers again, at the end of its ties. Breaking ties by DOM order was set aside, because nested Surfaces and detached hosts have no clear rank and ranking costs every frame.

`SurfaceRenderOrder.test.tsx` and `surfaceShadow.test.ts` check this.
