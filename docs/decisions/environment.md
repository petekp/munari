# Decisions: baked environments

Rules for `bakeEnvironment` and `useBakedEnvironment`, which bake a texture or a scene into the PMREM atlas that a scene's `environment` reads. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="135"></a>

## #135 — One claim decides a scene's environment, and a bake never draws a pipeline it has not built

Every source bakes through three's `fromScene`. A source change at the same face size and family bakes into the same atlas, so no material rebuilds. An atlas is cleared once when it is made, because Chrome drew black from one sampled before its first bake.

### Claims

Each scene keeps a list of claims, with the value it had before the first one.

- A claim is assigned at once when the scene shows nothing or an unbaked claim, the canvas has drawn no object of the scene, and the source is drawable. Materials then build once, against the texture they keep. Any other claim is assigned after its first bake.
- A released claim stays assigned until the claim replacing it can show as much. So swapping one environment component for another in one commit never shows the original value.
- A claim covered by a newer assigned one does not bake.

### Pipelines

A bake whose pipeline key was never built starts a prebuild and waits for it, then reads the key again. After three new keys in a row it bakes without waiting, or a scene whose key always changes would never bake.

Every asynchronous build on a renderer, the baker's and the canvas's, resolves only after the builds still in flight when it finished (`surfacePipelineBuilds.ts`). three gives no promise for a pipeline that another build started, and skips draws whose pipeline is not ready, so without this wait a second hook baked black. A build that never settles therefore holds every later one on its renderer. Development names it after 10 s (#42), and nothing forces it to settle.

Inside a `SurfaceCanvas`, a bake sends its renders straight to three, past the canvas's wrappers, and restores the renderer's state.

### Live bakes

A live hook bakes at most once per frame, on the first outermost render of its scene. A failed bake clears the pending change and sets no timer, and at rest nothing runs. A new `maxBakesPerSecond` moves the next deadline and asks for no bake.

Live bakes spend at most a third of wall time as GPU time (`LIVE_BAKE_GPU_SHARE`), because on a slow GPU they otherwise took nearly every frame. The budget holds one burst of 16.7 ms, a third of `LIVE_BAKE_GPU_WINDOW_MS` (50 ms), which is one 60 Hz frame. A shorter window skipped bakes the budget could pay for, and a longer one lets a burst delay the page's frames for longer. A bake starts only while the budget is not overdrawn. One long bake cannot be split.

On WebGPU a bake's time is the union of its passes' intervals, because the passes overlap and their sum overcounts (platform.md #54). A page that cannot time the GPU is paced by `maxBakesPerSecond` alone.

### Static bakes and release

A static hook bakes outside any draw and frees its generator. The hook joins only a `<Loading>` boundary that has not loaded, as kind `'environment'`. It is done once the canvas drew the scene under its bake or a newer one, or once its first bake failed. A source is reported released only after every prebuild and bake that reads it has settled. #134 frees the atlas.

### Checks

`probe:environment-bake` holds a bake to a mean ΔE2000 of 1.0 and a maximum of 2.0 against three's own atlas, on both backends. Its `live-gpu` modes fail when the bakes between any two starts cost more than a third of that stretch plus one burst (`gpuShare.mjs`), judged against bakes the page times itself. The faults are `whole-gpu` and `unpaced`. A pass does not prove that the share held, because the timed bakes set the unit. `environmentClaims`, `environmentPacing` and `environmentSource` have unit tests, and `probe:live-bake-stall` is run by hand.
