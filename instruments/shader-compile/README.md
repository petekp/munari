# shader-compile

Checks that the lab's shaders compile and link. `npm run gate:shaders`.
Three generates each shader from its node graph only in a browser, so
nothing else in CI can tell a working one from a broken one: typecheck,
lint, and the unit suites see the node calls, never the WGSL or GLSL
they produce. This gate hooks
shader compiles and program links from inside the page, walks the logo
scene through the states that build materials (page, scene, extruded,
mesh body, back to page), then opens every other lab scene whose page
builds node materials, and prints every error against its own source lines.
The walk reads the letter material's uniforms through a wrapper the gate
adds around `createLetterMaterial` when it serves the lab. Every other
scene opens at `?scene=<id>&framed`: the scene and its own panels, without
the lab's navigation shell.

On WebGPU, each `createShaderModule` call counts as a compile and each
render pipeline as a link. Errors come from each module's
`getCompilationInfo()` and from the device's uncaptured errors. On the
WebGL 2 fallback (`MUNARI_BACKEND=webgl2`), the gate hooks
`compileShader` and `linkProgram`. Either way it fails on any error, or
when it sees no compile or link at all. A planted WGSL error failed it on
both backends (2026-10-08).

## Which scenes it opens

The list comes from the lab's scene registry, not from the gate. A scene's
entries are the modules in its folder that the lab outside `scenes/`
imports (`App.tsx`, `demoPages.ts`, `ThreeRoomStage.tsx`). Its page is
everything those entries import, followed through relative and `@/`
imports. A scene owns the modules of its folder that its page reaches, and
a module in another scene's folder that the other scene's own page never
reaches. Gallery owns the refraction material for that reason: the
refraction scene draws on the GPU entry and never loads three.

A scene builds node materials when a module it owns imports a value from
`three/tsl`. A scene with none is not opened. A module with such an import
that no scene's page reaches is printed at the start of the run.

## What proves a scene

The gate turns on three's `Node.captureStackTrace` before any lab code
runs, so every node records the files on the stack that created it. For
each shader three builds, the gate keeps the generated code and those
files. A scene's step passes once a compiled module's source equals code
built from nodes that a module the scene owns created. The proof is that
three generated one of the scene's own materials and the browser compiled
it without an error. It does not prove that every material of the scene was
built, and it says nothing about pixels.

Most scenes build their materials on load. Five build them only after a
person moves content into 3D, so `SCENE_INPUT` in `run.mjs` holds that
first input: candidates, controls, gravity, postcard and gallery. A
material that only a later input or a variant URL builds is not checked,
such as the other candidate studies, the Postcard stamp, and the
variants of the prototype scenes. Each step prints the files whose nodes
compiled, so a reader can see what it covered.

A deliberate fault, an invalid WGSL function appended to every fragment
shader built from one scene's nodes, failed that scene's step with the
WGSL error and its source line, for each of the 22 scenes (2026-12-02, m2).
A scene that never built its materials (gallery, before it had an input)
failed with "did not reach its state". The Crystal material, which failed to
compile on `main` until 2026-12-01, is the fault this coverage exists for:
three built it twice at load, and the second build reused WGSL the first
had cached with other uniform names (`crystalSolidNodes.ts` has the mechanism).

## Texture slots that change filterability

three reads whether a texture can be filtered twice in one node build: once
when it binds the texture and once when it declares it. An asynchronous
build pauses between the two, and a frame that swaps the slot's value in
that pause gives a shader that declares a sampler its pipeline layout
lacks. Light's lamp backdrop swapped 1×1 nearest-filtered placeholders for
linear-filtered canvases, and failed to link in about one run in ten
(2026-12-02, m2). So the gate watches every texture slot of every graph it
builds, each frame, with three's own `isUnfilterable`, and fails a step whose
slot changed. That fails on every run, not only when the swap lands in a
pause: with the backdrop's old placeholders it failed Light and Postcard.
WebGL 2 has no separate samplers and is not checked this way.

Each step loads its scene and gives its input within 120 seconds, then
waits up to 30 seconds for its state, then until no shader has compiled for
half a second, and prints how long it took. On a hosted runner's software
GPU the Postcard page runs at 1 to 4 frames a second and became ready after
34 seconds (2026-12-02), so the input has its own bound.
The check does not judge that time. A hosted runner took 7.65 seconds to
return to the page, in one run on 2026-09-29.

It exists because a shared GLSL block once dropped two sampler
declarations: used in both stages, declared in neither. The unit suite
guarding that block passed, because it checked that no uniform was
declared twice, never that each was declared at all. The failure
surfaced two commands later as a phase-wait timeout inside the
crossing-flash gate (2026-08-14, since removed). This is the cheapest
gate in the repo and the one the others assume.
