# Decisions: pipeline builds

Rules for when `SurfaceCanvas` builds render pipelines, what it draws while they build, and when it frees a texture. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

three 0.186 builds a missing pipeline at the draw, with a call that blocks the GPU process. That froze whole frames, for 183 to 250 ms on Genie's first flight (Chrome, m2, 2026-11-22). Nothing is built ahead on the WebGL 2 fallback or outside a `SurfaceCanvas`. #76, #81 and #134 are about three.js. #155 is about `/gpu`.

<a id="76"></a>

## #76 — A presenter first draws with pipelines already built

A `Surface.Mesh`, and a `FrameSurface` with a `presentation` requirement, stays hidden until `compileAsync` has built every pipeline its material draws with: its own write flags, the same with color on, and all writes off. The page, or the presenter it replaces, holds meanwhile. If a build fails, development logs it and the presenter draws anyway.

A build starts inside the draw of the scene that holds the mesh, so it gets that draw's target and output node (#72). three keys the pipeline by the renderer's output settings after an await, so while a build is pending the renderer rests with the settings the draw sees. Calling `compileAsync` outside a frame still left blocking builds.

`Surface.Prewarm` builds the same pipelines before any presenter mounts. three writes a material's shader text again for each new material, even when the pipeline exists. A presenter that mounts often wears the material the prewarm built, as Genie's sheets do (`genieSheets.ts`). While that prewarm is mounted with its builds finished, such a presenter draws at once, and its own builds finish behind it. In Safari each step of a build waits for a frame even when the pipeline is cached. Waiting for those builds held Genie's window on the page about 33 ms longer after each press (Safari 27.2, m5, 2026-12-31). `SurfaceCanvas` builds the mipmap pass while the renderer starts.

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

## #155 — On `/gpu`, a card at rest builds its pipelines before its first lift

A `/gpu` Surface at rest on the page draws nothing, so it used to ask for no pipeline. Its first lift asked for all of them, asynchronously, and the page showed the card until they were built. Chrome keeps drawing meanwhile. Safari does not: while a canvas draws, each new pipeline stops the page's frames. The first press in Refraction stopped them for 361 ms at the longest and 1,102 ms in all (M5, 2026-12-29, before any build ahead).

So a mounted Surface that is not in the scene asks for what its lift will draw with. No app writes a line for it. `Surface.Prewarm surfaces={[…]}` is for a card that is not on the page yet, such as one that mounts at the press. Both go through one queue for each renderer.

- The queue makes each card with the code a lifting Surface uses, then drops it. Its pipelines stay in the renderer's cache under the keys the Surface asks for, so no second list of keys can fall out of step.
- Cards that draw alike are one build. 50 equal cards make one.
- One card builds at a time, while the page is idle and the canvas draws nothing. A lift stops the queue before its next draw. The four-sample versions that turned cards need (#148) come last. While the canvas draws, only the versions its last frame needs are built.
- A card asks again when its look changes at rest, and for the new renderer after a device loss. One that lifts or unmounts leaves the queue, and so does one whose shader cannot be downloaded.
- A canvas that never stops drawing builds nothing ahead. In an early version, builds that ran beside one animated card stopped the page for about 6 s in all as it loaded, against 0.5 s without them (2 loads each). Its cards build at their first lift, and `onReady` waits.

Some lifts still build:

- A card that gains its first CSS shadow or outline on hover or press builds the pad draw then. The queue reads the CSS once, when the card's turn comes.
- A card whose `onFrame` calls `deform` without `segments` builds its bent shadow at its first bend. With `segments`, the queue builds it.
- A light panel added to the canvas while a card with a `finish` rests changes its shader, and the card does not ask again.
- Where no capture engine runs, only a lone image or video can lift, and it builds then.
- A new `materialFactory` in every render asks again in every render. Keep it stable, as for the lift itself.

Measured in Safari 27.2 on the M5, on a first visit with no shader cached (medians of 4 or 5 loads, 2026-12-30). A stop is a gap over 50 ms between two page frames:

- The four demos that name no card, pressed 5 s after they are ready, ask for no pipeline. The median of the longest gap after the press is 29 to 36 ms. That shows no clear difference from naming each card.
- 50 cards that draw alike, pressed at 5 s, stop the page no more. The stops added up to 2.0 s before. Everything is built 3.7 s into the load.
- 13 looks among 50 cards are still building at 8 s. A press then, on the look built last, stops the page for 0.55 s in all, against 2.2 s, and still asks for two pipelines. A press at 1 s stops it for 2.1 s, against 2.3 s. The next press can then wait for a build that runs: its longest gap was 66 ms, against 20.
- 13 looks beside an animated card show no gain, because nothing is built ahead while the canvas draws.
- The longest gap while a page loads grew by at most 7 ms at the median.

A later visit gains less, because Safari keeps the shaders. Phones, slower Macs, real hand input, GPU time and energy were not measured.

A page whose cards never lift pays for this too. Once idle, it builds those pipelines and downloads the drawing code it used to fetch at the first lift: 54 kB gzip for a card with a finish, a shadow and an edge light, 83 kB for the 13 looks. The build code itself is 1.7 kB of that. The builds opened no gap over 50 ms between page frames while the canvas rested.

`SurfacePrewarm.test.tsx` rests and lifts a card of each kind and fails if the two ask for different pipelines. It also fails if a card builds while its canvas draws.
