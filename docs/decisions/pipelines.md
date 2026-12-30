# Decisions: pipeline builds

Rules for when `SurfaceCanvas` builds render pipelines, what it draws while they build, and when it frees a texture. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

three 0.186 builds a missing pipeline at the draw, with a call that blocks the GPU process. That froze whole frames, for 183 to 250 ms on Genie's first flight (Chrome, m2, 2026-11-22). Nothing is built ahead on the WebGL 2 fallback or outside a `SurfaceCanvas`. #76, #81 and #134 are about three.js. #155 is about `/gpu`.

<a id="76"></a>

## #76 — A presenter first draws with pipelines already built

A `Surface.Mesh`, and a `FrameSurface` with a `presentation` requirement, stays hidden until `compileAsync` has built every pipeline its material draws with: its own write flags, the same with color on, and all writes off. The page, or the presenter it replaces, holds meanwhile. If a build fails, development logs it and the presenter draws anyway.

A build starts inside the draw of the scene that holds the mesh, so it gets that draw's target and output node (#72). three keys the pipeline by the renderer's output settings after an await, so while a build is pending the renderer rests with the settings the draw sees. Calling `compileAsync` outside a frame still left blocking builds.

`Surface.Prewarm` builds the same pipelines before any presenter mounts. three writes a material's shader text again for each new material, even when the pipeline exists. A presenter that mounts often wears the material the prewarm built, as Genie's sheets do (`genieSheets.ts`). `SurfaceCanvas` builds the mipmap pass while the renderer starts.

Outside a `SurfaceCanvas`, a presenter's first render suspends while Munari's scene module loads. Put a `Suspense` boundary above the `Canvas`.

`surfaceCompile.test.ts` and `SurfacePrewarm.test.tsx` check this. `instruments/genie-first-flight` measures it by hand.

<a id="81"></a>

## #81 — A SurfaceCanvas draws nothing whose pipelines are not built

The canvas holds every mesh, point set, line and sprite back from a screen draw until its pipelines are built.

- A new object draws nothing meanwhile, unless a look still in use has the same pipeline key.
- An object whose material changed keeps its last built look.
- An object whose own state changed, such as its attribute set or a mirrored winding, draws nothing. Its old look on the changed object would need a pipeline nobody built.
- Objects that one draw asks to change look, such as every finish when the key light gains a size, keep their last look until all are built. Then they change in one frame.
- A light that joins stays off until the builds it causes finish. A removed light can change the frames drawn while a replacement builds.

A cold object is missing for 13 or 14 frames (`probe:hold-object-keys`, m2, 2026-12-02). So a check that reads the canvas after a fixed number of frames can see it empty. Wait for a complete draw instead. A draw is complete, for `<Loading>` and for the probes, when the latest screen draw of each scene and camera held nothing back, replayed no stale bundle, and no built presenter waits to be shown. A running build alone does not count, because `Surface.Prewarm`'s stand-ins are never drawn.

### How it builds

An object with nothing to show builds at once. The others take turns: a draw starts their builds until 2 ms have passed, which is usually one build. three makes a shader in JavaScript on the main thread, and a build cannot stop halfway. Started together, 12 cards in 10 finishes froze the page for 200 ms when their key light gained a size. In turns the longest frame is 26 ms, against 24 ms with no change, and the new look shows after about 465 ms, against about 310 ms before (m5, Chrome 159, 12 page loads each, 2026-12-26). A build starts only while its scene has the lights and environment it was asked for. It uses the camera that asked, because three takes the lights and the projection from it. Every camera that draws the scene shows the state before until each object any of them draws is built. An object that goes back to the look it draws keeps the other for 10 s, with what is built of it, so an environment that switches back and forth still gets shown. An object that leaves the scene gives up its turn, and the others stop waiting for it.

A change that comes while objects wait starts their builds over. After 500 ms an object whose material keeps changing shows each look it waits for before it asks for a newer one. So a material that changes in every frame is drawn some frames late.

An object that appears while a changed scene waits is built for the state on screen first, ahead of the others. It shows as soon as that is done, and then takes its turn for the new state. The switch waits for a new presenter that is already being built, which would otherwise stay blank for a second build. After 1 s an object that appears is built for the new state, because cards that kept arriving held the old state for good. It is blank until the switch, so the other builds then all start at once. A card added 100 ms after an environment change showed after about 76 ms, against about 72 ms with no change (m5, Chrome 159, 12 page loads, 2026-12-26). When a light has left, the state before cannot be built any more. All the other builds then start in one draw while an object is blank, because a short freeze is better than a longer blank.

A changed scene cannot show a state between two others. If it changes again after its objects have waited 500 ms, their builds all start in that draw, and the page can freeze as it did before turns. A scene that changes faster than all its builds take keeps its old state until it rests.

Builds with the same key share one build. The stand-in shares the object's own per-instance values, because one built from copies froze them. Each object is compiled with its own call: three builds a compile's objects across awaits and reads its context as it is at that moment, so compiling a whole scene at once left blocking builds. A clone's node build also gets a pipeline under every other flag set of its side, because three's WGSL for one key is not always the same text.

A `BundleGroup` replays what it recorded, so the canvas records it again once no build is running and its last recording lacked an object. It remembers this per camera, as three does.

Renders into a target are not held, because a bake drawn once with something missing keeps the gap. `prebuildPipelines(renderer, draw)` runs a repeatable bake once as a dry run, with one `compileAsync` per object and frustum culling off. A renderer outside `SurfaceCanvas` that draws to the screen can use `waitForDrawPipelines`, as Light's lamp does.

The canvas does not hold material arrays, `BatchedMesh` or an object in an enabled `ClippingGroup`, and it does not build shadow passes ahead.

`surfaceHold.test.ts`, `surfaceLooks.test.ts`, `surfaceCompile.test.ts`, `surfacePipelineBuilds.test.ts`, `gate:frame-surface` and `probe:hold-object-keys` check this.

<a id="134"></a>

## #134 — A texture released on a SurfaceCanvas is freed once the canvas cannot draw it

On a renderer that no `SurfaceCanvas` owns, `releaseWhenUndrawn(renderer, { texture, free })` frees a texture at once, because WebGPU keeps it alive for work already submitted. On a `SurfaceCanvas` it is freed at the end of a drawn frame, once all of these hold:

- No scene the canvas draws shows it as an environment or background, or samples it through a material. While one does, it stays in GPU memory, and development warns once.
- No scene drawn in that frame is held against it (#81). The hold draws under the last built environment until the new looks are ready.
- No look that can stand in for an object samples it, and no presenter waiting to be shown does.
- Every render bundle the canvas draws has been told to record again, because three replays a bundle's recorded bind groups.

Each scene keeps its own held state. The compiler lives as long as its renderer. One removed with releases waiting hands them to the next compiler on that renderer, or frees them when there is none. A release asks a demand canvas for a frame.

`surfaceTextureRelease.test.ts`, `surfaceCompile.test.ts` and `surfaceHostBridge.test.tsx` check this.

<a id="155"></a>

## #155 — On `/gpu`, a page names the cards whose pipelines it wants built ahead

A `/gpu` Surface at rest on the page asks for no pipeline. Its first lift asks for all of them, asynchronously, and the page shows the card until they are built. Chrome keeps drawing meanwhile. Safari does not: while a canvas draws, each new pipeline stops the page's frames. The first press in Refraction stopped them for 361 ms at the longest and 1,102 ms in all.

`<Surface.Prewarm surfaces={[…]} />` names one entry for each kind of card, with the props that choose its pipelines. The build makes each card with the code a mounting Surface uses, then drops it. Its pipelines stay in the renderer's cache under the keys the Surface asks for. So no second list of keys can fall out of step. Entries are whole cards, because separate lists of materials and options would build every pairing, and most are never drawn.

- Each card starts its builds when the page is idle, one card at a time. The four-sample versions that turned cards need (#148) come last. A canvas that draws keeps its frames, and no frame waits for a build.
- A card with a material also gets the pad draw. Whether it needs one depends on the CSS shadow of content that may not be mounted. Copy and Distortion Wave each build four pipelines this way that they never draw.
- A build that fails leaves the cache, so the Surface builds it again at its lift.
- The build code loads with the first list. A page without one downloads only the component.

The same press 5 s after the page is ready then stops no frame for more than 50 ms: 31 ms at the longest, with no pipeline asked for. The builds themselves stop no frame during the load. They finish 2.1 to 2.7 s into it, and in Flight, which has 18, after 3.9 s. A press right at load still stops Safari about as before: 389 ms at the longest against 371 ms (M5, medians of 5 loads, 2026-12-29). Phones, real hand input and GPU time were not measured.

`SurfacePrewarm.test.tsx` lifts a card of each kind and fails if it asks for a pipeline the build did not make.
