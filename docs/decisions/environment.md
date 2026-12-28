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

### The blur of each roughness

A level of the atlas holds the lobe of the roughness three's reader looks it up at. three's own bake numbers its levels evenly from roughness 0 to 1, and its reader does not, so surfaces reflected their surroundings too sharply. `environmentLevels.ts` writes the right blur into three's own passes. The number of passes stays the same, and so does what a material reads.

three stores the levels from roughness 0.21 up on 16 px faces, and reads the sharpest level as it was drawn. So a reading can be off even when every texel holds the exact lobe at its centre. The table compares that with the bake and with three's own. Each number is the worst of 400 directions, with 256 px faces. The studio's walls are 0.22 and its brightest light is 2.6 (M5, 2026-12-28).

| Roughness | Room | Exact texels | Bake | three's own |
| --- | --- | --- | --- | --- |
| 0.05–0.08 | even | 0.039 | 0.081 | 0.120 |
| 0.05–0.08 | gradient | 0.080 | 0.156 | 0.184 |
| 0.09–0.35 | even | 0.050 | 0.052 | 0.148 |
| 0.09–0.35 | gradient | 0.199 | 0.119 | 0.339 |
| 0.4–1 | even | 0.010 | 0.015 | 0.127 |
| 0.4–1 | gradient | 0.049 | 0.032 | 0.253 |

Below 0.09 most of the error is the edge of a light that three draws without smoothing. Why the bake misses more than exact texels do at 0.26 is not known. Exact texels are not the best a 16 px face can do, because reading between two texels blurs too. The bake's blur leaves room for that, so it can be nearer.

### Live bakes

A live hook bakes at most once per frame, on the first outermost render of its scene. A failed bake clears the pending change and sets no timer, and at rest nothing runs. A new `maxBakesPerSecond` moves the next deadline and asks for no bake.

Live bakes spend at most a third of wall time as GPU time (`LIVE_BAKE_GPU_SHARE`), because on a slow GPU they otherwise took nearly every frame. The budget holds one burst of 16.7 ms, a third of `LIVE_BAKE_GPU_WINDOW_MS` (50 ms), which is one 60 Hz frame. A shorter window skipped bakes the budget could pay for, and a longer one lets a burst delay the page's frames for longer. A bake starts only while the budget is not overdrawn. One long bake cannot be split.

On WebGPU a bake's time is the union of its passes' intervals, because the passes overlap and their sum overcounts (platform.md #54). A page that cannot time the GPU is paced by `maxBakesPerSecond` alone.

### Static bakes and release

A static hook bakes outside any draw and frees its generator. The hook joins only a `<Loading>` boundary that has not loaded, as kind `'environment'`. It is done once the canvas drew the scene under its bake or a newer one, or once its first bake failed. A source is reported released only after every prebuild and bake that reads it has settled. #134 frees the atlas.

### Checks

`probe:environment-bake` holds a bake to a mean ΔE2000 of 1.0 and a maximum of 2.0 against three's `fromScene` with the same blur per level, on both backends. It also reads a scene whose lobes are known, and fails when a reading from roughness 0.35 up is more than 0.03 off, or the average at a roughness from 0.11 to 0.305 more than 0.015. It also fails when three's own bake is less than 0.1 off, because the correction is then no longer needed. Its `live-gpu` modes fail when the bakes between any two starts cost more than a third of that stretch plus one burst (`gpuShare.mjs`), judged against bakes the page times itself. The faults are `whole-gpu` and `unpaced`. A pass does not prove that the share held, because the timed bakes set the unit. `environmentClaims`, `environmentPacing` and `environmentSource` have unit tests, and `probe:live-bake-stall` is run by hand.
