# environment-bake

Checks `bakeEnvironment` and `useBakedEnvironment` (decisions.md #135) in
headless Chrome: what a bake draws, when a live bake runs, which environment
a scene shows, and when a source is released. `npm run probe:environment-bake`.
It exits 1 when any mode fails.

Each mode loads the page once, waits for the mode's record to say it is done,
and judges the record in Node (`environmentBakeVerdicts.mjs`, with
`liveBakeVerdicts.mjs` for the live modes). Colours are compared in CIEDE2000
under D65 (`instruments/colorDifference.mjs`).

- `atlas` and `atlas:webgl` bake on their own renderer, WebGPU and its WebGL 2
  fallback. A row of five mirror spheres, roughness 0 to 1, is drawn under
  three's own atlas and under the bake. Each case fails when the mean
  ΔE2000 over the spheres passes 1.0 or any pixel passes 2.0:
  - a scene source at face 16, 64 and 256: a sphere coloured by direction
    from a cube texture, against three's `fromCubemap` of that texture.
    three's `fromScene` is no reference, because it draws each face a texel
    short of what its reader expects and applies near and far only at
    its shared camera's first render;
  - the same at face 256 with Chrome hand's near 1 and far 200, and a box
    inside the near plane that must not show;
  - texture bakes from an equirect, an equirect in UV mapping, a cube
    texture and a cube render target, against three's texture path;
  - three lab scenes' old calls to three against the bakes they make now:
    the room blurred by 0.04 (Light, Lamp, Polymer) and by 0.01 (the finish
    rig), with three's faces drawn as the bake draws them so that only the
    blur is judged, and a 1024 × 512 half-float equirect (Workspace, the
    cutaway). The room calls are also logged exactly as the scenes made
    them, without a bar. Knobs bakes as the equirect case does, Chrome hand as the
    near-plane case.

  The cases also fail when three's
  spheres are dark, which would compare nothing. The mode also fails on any
  of these:
  - an atlas size at face 16 to 256 that differs from three's;
  - a texture bake that draws three's clear-colour box;
  - a scene bake that draws no box, so the counter sees nothing;
  - a change to the renderer's target, face, mip level, clear colour, tone
    mapping, colour space or background across a bake, including one that
    throws;
  - on WebGPU, an abort during the prebuild that does not reject with the
    abort reason, or that settles while a pipeline build still runs.
- `live-rate:20` and `live-rate:45` call `markChanged()` every frame. Each
  fails unless the bakes per second, over 3 s after the first 500 ms, are
  within 1 of the lower of the rate and the frame rate.
- `live-rest` changes the source at 100/s for 1 s on a demand canvas, at
  20/s, then once more 5 ms after the next bake, which only the rate's
  timer can bake. It fails on fewer than 15 or more than 22 bakes in that
  second, on a last change that is never baked, on more than one bake
  after the changes stop, on more than 1.5 frames per bake while they run,
  and on any frame drawn 250 ms after the last bake.
- `live-throw` throws from `beforeBake`. It fails unless exactly one error
  is reported, no bake completes and no frame follows the error.
- `live-gpu` and `live-gpu:webgl` bake a scene whose material costs the
  GPU tens of milliseconds, on WebGPU and on the WebGL 2 fallback. The page
  first times 3 of three's own bakes of that scene, `PMREMGenerator.fromScene`
  at the bake's face size, with the GPU's timer: on WebGPU through its own
  queries on each of the bake's passes, on WebGL 2 one query around the
  bake. A live bake draws the same `fromScene`. Then it
  bakes at 60/s with `markChanged()` every frame, and once the live bakes
  stop it times 3 more of three's bakes. Each live bake counts as the
  fastest of all 6 less 20%. Each
  mode fails when the bakes from one start to a later one cost more than a
  third of that stretch plus one burst of 16.7 ms, a third of 50 ms
  (decisions.md #135, `gpuShare.mjs`). Its setup fails on fewer than 3 of
  three's bakes before or after the live bakes, on fewer than 3 live bakes,
  or on three's bake under 10 ms, where a third of
  the GPU fits in about two frames. A cube render alone is too low a
  bound: on CI's SwiftShader bakes on every frame came about twice a cube
  render apart, so a live bake that never waited read as only about a
  third of the GPU. A correctly paced run reads about 0.8 times the
  calibration over the live bake's cost, so a calibration more than about 1.25
  times a live bake fails a correct library. On WebGL 2 one timer query runs at a time, so
  the page cannot time a bake the library is timing. `ENV_BAKE_FAULT`
  serves the faults these modes must fail on (`faults.mjs`): `whole-gpu`
  gives live bakes the whole GPU, and `unpaced` never waits on the budget.
  `npm run gate:fault -- environment-bake whole-gpu` runs one and judges it.
  CI's `gpu-gates` job runs both after the probe.
- `frame-order:contact` and `frame-order:post` draw a contact-shadow pass
  with its own camera and material, and a post pass drawn after the scene.
  The page records 120 frames, and past them until 3 frames from frame 11
  on have baked, for at most 30 s. Each fails when a bake runs before the
  frame's callbacks, when a frame from frame 11 on bakes more than once,
  when fewer than 3 of those frames bake, or when `<Loading>` never
  completes. How many frames bake is the
  GPU budget's to decide: at about 6 ms a bake on m2's Metal, a third of a
  60 Hz frame pays for most frames but not all.
- `swap`, `drawn-first` and `siblings` judge the colours a mirror sphere
  shows, frame by frame, as one hook replaces another. Each fails on any
  other order of colours than the one its claim rule gives, such as a frame
  of the earlier environment after the newer one showed. In `swap` and
  `drawn-first` the newer texture gets its image 200 ms after mount, so a
  wrong assignment stays on screen for frames rather than for less than
  one; with the image at once its bake landed before the next frame and
  hid the fault. `siblings:late` gives the red one its image 200 ms after
  the green one unmounts; it fails unless green stays until red shows.
  `siblings:fail`
  fails unless the surviving environment stays, one error is reported and
  `<Loading>` completes.
- `strict` and `plain` unmount the hook at frame 30 with and without
  StrictMode. Each fails unless the sphere reflects the green bake before
  the unmount and `onSourceReleased` runs once, after it, never for
  StrictMode's remount. The runner also fails when StrictMode built more
  pipelines than the plain mount.
- `released` unmounts a scene source while its pipelines build. It fails
  unless the source is released once, with no build still running.
- `reveal` gives an equirect its image after 500 ms. It fails when
  `<Loading>` loads before the first bake or before a frame shows it.
- `after-load` mounts a second hook after `<Loading>` loaded. It fails on
  any `[munari]` warning or a second `onLoaded`.
- `pipelines:scene` and `pipelines:texture` change a live bake's source,
  blur and position every 20 frames; `pipelines:static` makes the texture
  changes through a one-time hook. The scene's last change adds an object
  under a shader of its own where the camera of three's first face cannot
  see it. Each fails on any blocking pipeline build in a frame (for the
  one-time hook, also outside one), other than the mipmap pass three
  builds at a texture's first upload, on more than one environment texture
  across the changes at one face size, on fewer than 60 frames recorded,
  and when the sphere does not reflect each step's source by the step's
  end (green, red, blue, blue; the room only lit).
- `variants` and `variants:webgl` bake a cube texture whose +x face is
  red, then a room drawn into a cube render target with its red wall at
  +x, through one hook. three mirrors a cube texture made from images and
  not a render target, and its own `fromCubemap` matches the bake for both
  (the atlas mode's `cube` and `rt-cube` cases). So each fails unless the
  texture reflects green from +x and red from -x, and the render target
  red from +x and green from -x.

`STRICT_CAPABILITY=1` fails a run without WebGPU, or without WebGL 2 for
`atlas:webgl`; otherwise such a mode prints `SKIP`, and nothing was checked.
`ENV_BAKE_MODES=atlas,swap` selects modes.

The colour bars hold for the sphere row's disc pixels, not for every
direction of the atlas. Bake rates are judged against Chrome's frame rate in
headless mode. A missed blocking build is possible only if three builds a
pipeline through another device call than `createRenderPipeline`.

## Consumers in place

`npm run probe:environment-scenes` loads each scene that bakes an
environment cold from this checkout and from `BASE`, alternating which goes
first each round. It is a local probe for sizing a change, not a gate.

```sh
BASE=../munari-base OUT=.scratch/env-scenes ROUNDS=3 npm run probe:environment-scenes
```

`BASE` is another checkout with its own `node_modules`; an APFS clone of
this one's (`cp -cR`) works. Each load records blocking pipeline builds
(`createRenderPipeline` calls) from navigation to the end of the active
window, live GPU texture bytes after a 6 s settle, and frames and main-thread
time over 5 s with the pointer circling and 5 s at rest. Texture bytes count
every `createTexture` less `destroy`, by format, so they include cube
targets that three's own counter misses, and leave out the canvas's
swap-chain textures. `summary.md` prints each round's value per arm and the
mean paired change, without an interval: headless Chrome, a few rounds and
animated scenes give wide spreads. `SCENES=knobs,lamp` selects scenes.
