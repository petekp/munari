# Decisions: renderer and materials

Rules for how `SurfaceCanvas` renders: the WebGPU renderer, node materials, finishes, and recovery from GPU loss. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="69"></a>

## #69 — `SurfaceCanvas` renders with `WebGPURenderer`, tone mapping off

`SurfaceCanvas` creates three's `WebGPURenderer`, awaits `init()`, and falls back to WebGL 2 when WebGPU is missing. If the renderer cannot be created, it shows `fallback`. It requires `@react-three/fiber` 9.8.1 or later, because earlier versions race the async renderer factory.

Renderer tone mapping stays `NoToneMapping`, because three's final pass ignores `toneMapped: false`. A scene tone-maps in its own materials with `material.outputNode = toneMapping(mode, exposure, output)`. `shadows` maps to `PCFShadowMap` and has no `'soft'` option. Presentation receipts need a `SurfaceCanvas` (#72).

<a id="71"></a>

## #71 — Surface draws with node materials

`WebGPURenderer` runs no GLSL on either backend, so a `ShaderMaterial` or an `onBeforeCompile` splice draws nothing. A `Surface.Mesh` given a GLSL material reports it once in development.

Build a custom material from `useSurfaceNodes()`. It returns the capture as a texture node that samples encoded (#5), the radii and size as uniform nodes, and `radiusMask()`. The nodes keep their identity across a resize. A custom material or a finish draws the box, and a second mesh draws the pad beside it (#97).

Apply the corner mask with `applyCornerMask`, so a corner the capture already carries is not covered twice (#118). Return color through `encodedOutput`, which discards below `ALPHA_DISCARD_FLOOR` (#119). `alphaTest` was rejected because it reshapes alpha under `alphaToCoverage`.

`three` must be 0.186.1 or later. Before that, disposing a replaced geometry deleted the new geometry's buffers.

`surfaceMaterials.test.ts` checks the nodes.

<a id="72"></a>

## #72 — `SurfaceCanvas` draws through `DirectRenderPipeline`

Each fragment is converted as it lands on the canvas, which holds premultiplied sRGB. So blending happens in sRGB, as on WebGL, and added light survives over transparent pixels. Draws into a render target are unchanged. This needs the frame tail that only `SurfaceCanvas` provides.

- A custom material returns color through `premultipliedOutput` (premultiplied linear) or `encodedOutput` (premultiplied sRGB). A translucent one sets `premultipliedAlpha: true`.
- A material that samples the canvas divides out the alpha and decodes each sample first. three's stock transmission does not, and draws too bright.
- `registry/glass/` avoids this by rendering the scene into its own target.

`gate:frame-surface` and `gate:stress-page` check this.

<a id="73"></a>

## #73 — `SurfaceCanvas` replaces a lost renderer

A renderer that loses its GPU never draws again, on WebGPU or WebGL 2. `SurfaceCanvas` then returns every Surface to the page, hides the dead canvas, shows `fallback`, calls `onRendererLost`, and remounts with a new renderer. Every Surface reports the page before `onRendererLost` runs.

The GPU process can also take the capture canvas's 2D context down with it. A restored context starts transparent. Both capture engines discard the old paint receipt, request a new paint on restoration and reject a read begun before restoration.

The page keeps its live content until the replacement has drawn a fresh upload for every part. If a focused field or selection then moves into the capture host, that part owes another capture of the live node. Only a draw that writes color can release the page. The [lifecycle probe](../../instruments/api-instance/README.md#visual-continuity-during-gpu-loss) checks the form's pixels through recovery.

A replacement lost within 10 s (`REPEATED_LOSS_MS`) is not replaced, so a GPU that fails every frame stops after one retry. The canvas then reports `'renderer-unavailable'` to its `<Loading>`, its Surfaces and the page's browser refusal (#82, #130).

A `/gpu` canvas whose engine code fails to download reports `'renderer-unavailable'` too, hides, and leaves every Surface on the page and usable. It starts by itself once a retry gets the code (#79): the status goes to `'preparing'`, and `onReady` runs when it can draw. `onRendererLost` does not run, because no renderer was lost. A canvas refused for any other reason stays refused.

Unmounting `SurfaceCanvas`, or rebuilding its renderer for a changed prop, first returns every Surface to the page in the same way.

A lab scene with its own `WebGPURenderer` restarts through `useRendererReplacement`.

`gate:stress-page`, `probe:finish-body` and `gate:gpu` check this.

<a id="79"></a>

## #79 — A finish is data on the Surface, and the canvas lights it

`finish` is plain data on `Surface.Root`, `<Surface>`, `SceneSurface.Root` and `<SceneSurface>`, so page code can build it on the server without three. A field left out takes the neutral default. A layer is present while its object is present.

- Changing a value writes a uniform and rebuilds nothing. Static frames write no buffers.
- Adding or removing a layer, or changing the relief kind, the side or the environment kind, rebuilds that Surface's material once. On three.js, so does giving a finish its first `detail.angle`. The old one draws until the new one is ready.
- On three.js a mesh of more than one cell wears the shader of a bent mesh from its first frame, flat or bent, so a bend rebuilds nothing. Built at the first bend, that shader left the card lit as flat for 3 to 5 frames (M2, 2026-12-26).
- `detail.angle` turns the relief of every kind about the card's center, in degrees clockwise as CSS `rotate()` does. It turns the anisotropic highlight by the same amount, because grooves stretch the highlight. A second angle to keep in step would let the two drift apart.
- A `Surface.Mesh` given a `material` wears that material instead.
- On three.js a finish follows the mesh's `transparent`: an opaque mesh writes depth and does not blend, because blending there lightened Optics' 1 px outlines by about 33/255. On `/gpu` a finish always blends premultiplied (#5), and writes depth while its body has a color (#150).
- On a bent mesh, a finish's light, grain and glass follow the bend on both renderers. Where neighbouring vertices turn together, the light blends across the triangles, so a curl's highlight is smooth. Where one vertex turns alone, it is a crease and each side keeps its own light. `surfaceNormalLaw.ts` owns the rule. It reads a grid of cells, so a three.js mesh of another shape keeps the lighting of its own normals.
- On `/gpu`, building planes, bending them and working out these directions count against 4 ms per frame, across all canvases on the page. Builds and bends always run to their end. The directions of a Surface that is lifting are worked out after all bends of their canvas's frame. They take what is left, and at least 1 ms, over several frames. A frame that the app steps by hand (`frameloop="manual"`) gets them all at once. The lift waits for them (#65), so the scene never shows a plane with part of its directions. In the scene nothing covers the Surface, so a new bend gets all its directions in the frame that draws it. `meshWork.ts` owns the allowance. `planeNormals.test.ts` and `surfaceNormalsLift.test.tsx` check this.

### Light

The canvas owns the lights. `lighting` on `SurfaceCanvas` places one key, one rim and one environment, for finish materials only. Under `lighting="none"` the scene's own lights light a finish. Every finish on a canvas sees the same lights, because three reads a light's uniforms once per frame. A finish that wants more or less light uses `lightGain`. The presets are tuned under the default studio lighting.

The rim comes from the upper left by default, so a beveled card is brightest at its upper left corner. That is the intended look. `rim.direction` moves it, in degrees clockwise from the top of the page, as a CSS gradient's angle runs, and `rim.elevation` sets its height. Both renderers resolve the rim in `rimLight.ts`.

`key.color` and `rim.color` are sRGB hex and default to two warm whites. An `edgeLight()` without its own `color` takes the key's, and so does the light scattered through a finish with `scatter`. On `/gpu` both colors are in the frame uniforms, beside the lights' places, so a developer's own material can read them. Carrying them in each finish's uniforms was rejected: a developer's material could not read them there, and every Surface would write the canvas's values again. A new frame field goes at the end, so a material compiled against the shorter frame keeps drawing.

`lighting.panel` is a bright rectangle that finishes reflect. The shader works it out for each pixel from the reflected ray, on both renderers, and `reflectedPanel.ts` resolves its options for both. Baking it into the room was rejected: a panel that follows the pointer would need a bake per move, and a baked edge is only as crisp as the texture. A second area light was rejected because it has no soft edge and lights matte bodies too. The panel gives no diffuse light.

Both entries' `SurfaceCanvas` starts with a 42 degree vertical field of view (`DEFAULT_CANVAS_FOV` in `canvasViewport.ts`). What a finish reflects depends on that angle, so with Fiber's own 75 degrees on three.js the same panel looked different on each entry. Raising `/gpu` to 75 was rejected because most lab scenes use 42. The cost is that a three.js scene that sets no `fov` shows less at the same camera distance, so it passes `camera={{ fov: 75 }}` to keep the wider view. A `fov`, a camera object or `orthographic` from the app is used as given. `surfaceCanvasCamera.test.ts` checks this.

While `panel` is set, the room leaves out its gray panel behind the viewer. Otherwise a black lacquer stays gray around the window unless `environmentIntensity` is lowered, which darkens every matte card as well. The cost is that matte cards get slightly darker. Adding or removing the panel rebuilds each finish's material once on three.js, where the old one draws until the new room and code are ready. On `/gpu` the change builds one more pipeline from the same shader, and the old one draws until it is ready. The `finishHasPanel` override leaves the panel's code out of the other pipeline, because a uniform check that skipped it still cost about 5 % of a frame's GPU time. Changing or moving the panel writes uniforms on both renderers. `finishRig.test.ts`, `finishLookup.test.ts` and `frameLighting.test.ts` check this.

On `/gpu` the shader works out the room instead of sampling a bake. `studioRoomAuthor.ts` holds the formulas, and each is fitted to the room in `studioRoom.ts`. The room's light on a matte face is a formula in the face's direction. In a reflection, each of the room's panels counts by the share of the blurred reflection that falls on it, and a rough reflection blends into a formula of its own. The matte light is not used there: from roughness 0.5 to 0.9 it put reflections further from the sampled lobes. A change to the room needs new fits, and `probe:finish-parity` fails without them.

Both renderers draw nothing smoother than roughness 0.0525, three's own limit. `/gpu` had 0.1, so clear coats and glass showed a wider, dimmer reflection of the key there. A brushed finish stretches its highlight along tangents of unit length on both. three's own tangents depend on the card's proportions, so the highlight was too wide on a card that is not square. `captureCards.mjs` in `gpu-finish-parity` compares every preset on both renderers.

A key with a `size` is a softbox. Both renderers share its 64 × 64 half-float tables. Smaller tables and a representative point with no table visibly changed glossy presets.

`createSurfaceLight()` holds the key's position in client CSS px, and each canvas converts it when it draws. So one handle lights several canvases, and moving it needs no React render: 0.9 ms of main-thread time against 3.8 ms for a state update at the page root (m2, 2026-11-26). A moving key, or a scroll past it, wakes a `/gpu` demand canvas only when a Surface there can show the change: a finish, a shadow, a custom material or a frame callback.

A finish's lit color goes through the Khronos PBR Neutral curve with one constant changed: it takes 0.013 linear off each channel instead of 0.04. Khronos sized 0.04 for a fully white room. The studio lighting adds 0.014 to 0.019 to a matte black card (m2, 2026-12-26), so 0.04 crushed near-black colors and tinted them blue: `#15161a` showed as 9, 9, 12 and now shows as 22, 22, 24. The cost is at pure black, where a matte card reads 22, 21, 19 instead of 11, 9, 7. Taking nothing off was rejected because every dark card turned gray. `finishToneMap.ts` and `finishNeutralToneMap` in `finishAuthor.ts` hold the same constant.

Each finish moves its final encoded color by up to half an 8-bit level per canvas pixel before it is stored, on both renderers. Smooth light on a dark card changes by a few levels across hundreds of pixels, and without this each level shows as a band. The noise holds still from frame to frame. Its span is 0.98 of a level, so a color already on a level, such as unlit ink, keeps it.

### Color on the page

A finish with a `color` sets `--munari-body` to that color on the page element and to `transparent` on the capture root, so the same content shows a flat color on the page and a lit body in the scene. While the capture root stands in for the page copy, as it does for a focused field before a crossing, it holds the color too.

### Loading

A page downloads only the finish code it shows. On three.js, the base, lights and bakes are one chunk, and film, sheen, scatter, crackle, transmission and each relief kind are one each. `/gpu` loads one of three compiled manifests: opaque, layered or transmissive. A finish's first frame waits for its code and its environment, and the card keeps its current presentation meanwhile. A `SceneSurface` has none, so it draws nothing until then. A Surface whose shadow module is unavailable casts no shadow.

Everything the packages download on demand goes through one loader, the kernel's `lazyModule.ts`, and `lazy-import/no-bare-import` rejects an `import()` outside it. A failed download is tried again while something needs it: after 1 s, then at intervals that double up to 60 s. A press, new focus or a new selection tries at once. In Safari, code that arrives while a file it imports fails stays unavailable until the page reloads.

Until a retry succeeds, the Surface keeps the look it has, reports `material-unavailable` if its material cannot draw, and no other Surface waits for it. A material's own code and static textures are retried the same way. A shader, layout or upload that the GPU refuses is not, because it would fail again.

A failed download is passed to `reportError` once per outage, in production too, and again only after that code has loaded and failed anew. Reporting each retry was rejected: a page left offline would send an error tracker one error a minute for each part it needs.

`probe:finish-body`, `finishLoader.test.tsx` and `gate:payload` check this. A flat card looks the same placed by a three.js scene as it does matched to the page, which `probe:finish-parity` checks. [`gpu-finish-parity`](../../instruments/gpu-finish-parity/fold/README.md) checks folds, and [`shared-light-layout`](../../instruments/shared-light-layout/README.md) scrolling and the lighting requests.

<a id="80"></a>

## #80 — A glass finish samples one copy of the canvas, decoded

Glass is a finish's `transmission` layer, `{ amount, thickness, dispersion }`. It shows what the canvas drew behind the Surface, bent by the face's normal, frosted by `roughness` and split into colors by `dispersion` (20 / Abbe number). `color` is the tint: the share of white that passes through a flat slab `thickness` CSS px deep. A separate tint field was rejected, because `color` would then mean nothing on glass.

On both entries, a glass blends on any mesh. On three.js it writes no depth. On `/gpu` its depth hides only its own far side (#150). Where the canvas behind it is empty, the page shows through unbent. Each sample divides out its alpha and decodes from sRGB (#72). The glass's own light is divided by the glass's coverage before it is encoded, for lit and unlit text alike. Without that, a clear card over an empty canvas washed out the page behind it. The page copy cannot bend anything, so paint its content with a translucent `var(--munari-body)`.

On three.js, each canvas has its own backdrop node (`finishBackdropOf`), and every glass on that canvas samples it. A render copies the canvas once, at its first glass draw, however many cards are glass. Each target the canvas draws to has its own copy, freed with a render target or with the canvas's device. One node for the page was rejected: three keeps a copy's size where its clones share it, so a second canvas could keep a copy of the wrong size and draw nothing. One node per card was rejected, because each card would copy the canvas. So a glass sees only what drew before that, and never another glass. Draw the backdrop first, with `renderOrder` if needed. Frost is 8 taps on the full-size copy. A mipmapped copy was rejected, because three builds its mipmap pass with a blocking call. A nested blur render was rejected, because it would run before the copy it reads.

On `/gpu`, materials with `needsBackdrop` draw in a second pass over a copy of the first, blurred through mip levels (`backdropBlur.ts`). The copy holds linear light, so every average, the GPU's own filtering included, is an average of light. An sRGB copy made text behind Frosted glass too dark and too wide. Frost is 16 taps in one fixed pattern. The level they read and the reach of the pattern add up to the blur that `roughness` and `thickness` ask for. Turning the pattern from pixel to pixel, as three.js does, was rejected, because it draws the error left between the taps as dots. So frost is smooth on `/gpu` and has a dot pattern on three.js.

`registry/glass/` is separate. It owns its render targets, so overlapping panels see each other and merge.

`surfacePipelineKey.test.ts`, `finishBackdrop.test.ts`, `finishLookup.test.ts` and `finishLoader.test.tsx` cover glass. `finishShaderOrder.test.ts` builds each finish layer's three.js shader and fails when it reads a value before setting it.

<a id="99"></a>

## #99 — A material reads a capture through its texture node's transform

Read a capture as `surface.map.sample(uv)`, `texture(surface.map)` or `texture(node, uv)`. Each applies the texture's `repeat` and `offset`, which select the border box inside a store that may hold a pad (#97) or a re-cut paint (#15). So uv 0..1 is the box. `texture(surface.map.value, uv)` skips them and stretches the whole store over the mesh. Texel reads (`textureLoad`, `textureSize`, `.load()`, `.size()`) count whole store texels, so scale by `repeat` to get the box's.

A custom material multiplies its output by the material's opacity itself, for example with `materialOpacity`. The pad mesh assumes it did, so below opacity 1 a material that ignores opacity is too opaque.

The lint rule `surface-texture/no-store-read` rejects raw and texel reads in this repository. It does not follow a capture passed as a plain texture or through another module. Nothing checks opacity.
