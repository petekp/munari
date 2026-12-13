<!-- review-gate author: claude-opus-5-5 -->
# Loading decisions

Status: decided 2026-11-26 and built: D1 B, D2 B, D3 A with C, D4 B, D5 A,
D6 A and D7 A. D8 stays deferred. Decisions #81 and #82 state the result.
Part of the [loading design](README.md).

Each decision lists its options, what each costs, and a recommendation.
Times come from [the measurements](measurements.md) on one machine.

## D1. The page look while a finish prepares

A finish card's body is drawn by its finish material. Until the lift, the
page presentation shows the card's text with no body. On Bench, cold,
that lasted 2.1 s.

| Option | What the user sees | Cost |
|---|---|---|
| A. Body color only | A flat card in the finish's color, then the lit finish | The finish API proposal already writes `--munari-body` on the page element. A glossy or foil finish changes visibly at the lift |
| B. A CSS look per finish preset | A flat approximation of the finish: color, a gradient for the light, and a shadow | Each preset carries a few CSS declarations to keep close to the material. The match is approximate under a dragged light |
| C. Hide the card until the lift | An empty area | Breaks "no blank". Needs app code |

Recommendation B. A low-quality image placeholder does the same for a
photo. So does a fallback font during `font-display`'s swap period. In
each, the content is readable and close to final before the swap. B
builds on A's body color.

## D2. A SceneSurface before it is ready

A `SceneSurface` has no page presentation. Knobs' panel is one. On a
cold load it was absent until 1.66 s on the shell's clock, then an empty
slab until 1.92 s.

| Option | What the user sees | Cost |
|---|---|---|
| A. Nothing, as today | An empty area, then the panel | No work. The panel pops in |
| B. A placeholder the app renders in the page | The app's own stand-in, such as the panel's frame in CSS | App code per scene. The library only says when to remove it, through loading-spec's Shown |
| C. A stand-in mesh with a shared basic material | The panel's shape in its body color, drawn in the scene | One extra pipeline per canvas, built before anything else. Its cold build time is unmeasured |

Recommendation B now, C later if more scenes need it. B uses
loading-spec's reporting with no new library behavior. C is Unreal's
default-material approach, and its value depends on that unmeasured build
time.

## D3. A scene that is ready late

The scene can become ready after the user has started reading or using
the page presentation.

| Option | Behavior | Cost |
|---|---|---|
| A. Lift whenever ready | The lift happens at readiness, however late | A late lift is visible. With D1's look, the change is small |
| B. A swap window in the library | Past a window, the page presentation stays for the page's life, as `font-display: fallback` does | A wall-clock rule in the library. loading-spec rules out time turning waiting into anything but a notice. The effect may never appear on a slow first visit |
| C. The app decides | The library lifts whenever ready. The app uses loading-spec's `late` notice to choose another path, as Light does | App code where it matters |

Recommendation A with C. It keeps loading-spec's rule that time is only a
notice. The notice counts visible real time as well as clamped frame time: at
2 frames per second the clamp stretched the postcard lamp's 4 s deadline to
70-94 s (hosted CI runner, 2026-12-05). The fixes in the [README](README.md#what-munari-does-by-default)
should shorten the wait. By how much is unmeasured, and one machine
cannot show how often a scene is late for real visitors.

A boundary past its deadline calls `onLate` only after each nested
boundary that is still loading and has a `late` of its own has called
its own, at its own `afterMs`, and in a later frame than any of them. A
nested boundary holds it only while it, or a boundary inside it, owes
such a notice; one that joins after the notice is not waited for. An
outer boundary that mounts before a nested one, such as the lab's reveal
around a scene whose code is still loading, otherwise reaches its
deadline first and reacts to a page the nested fallback is about to
replace. On m2, Postcard's 4 s native fallback sat inside the lab's 4 s
reveal: the reveal came 300 ms before the fallback in 2 of 3 full
`probe:light-opening` runs, and the button's shadow region then changed
by a mean 6.3% channel error (2026-12-10). With the scene's code delayed
600 ms, the reveal came before the fallback in 7 of 7 runs without this
rule and in none of 5 with it; with it the page was ready 4.9–5.4 s
after navigation. Those runs prefer reduced motion, the only mode in
which the probe compares shadows. Waiting keeps each nested deadline, so
the checks' longer `?lampDeadlineMs=` still holds the reveal on a
software renderer.

A nested boundary that is not mounted yet holds nothing. When the
scene's code takes longer than the reveal's own deadline, the Suspense
fallback in its place has to hold the notice instead:
`<LoadingPending holdLate />`, or `useLoadingWait(label, state, { holdLate: true })`
for a wait that gates content the same way. The hold ends when the
fallback unmounts or the wait is done, and the enclosing notice waits one
more frame, so content that replaces it can mount its own boundary from
a passive effect. The hold is opt-in because a wait that the late notice
itself ends, such as Light's and Postcard's `LoadingPending` before
their native fallback, would otherwise wait for itself.

Measured 2026-12-12 on m2 by probe:light-opening (Chrome 159, headless,
reduced motion, one load per arm), in the case `postcard-late-scene-code`:
Postcard's code delayed 5 s and its shadow worker stalled, so Postcard
falls back to native shadows at its own 4 s deadline. Without the hold,
the reveal marked the page ready at 4.6 s, with no content on the page,
0.7 s before Postcard's code arrived at 5.3 s. Postcard drew from 5.3 s,
and its button's shadow region then stayed up to 6.3% off its final
pixels (the mean channel difference over the region) until its native
fallback at 9.3 s. With the hold, the mark came at 9.3 s, 4.1 s after the
code arrived, and the region did not change after it. The case fails
without the hold.

A first visit at 100 KB/s with 300 ms latency does not reach this case.
An earlier variant of the probe measured the reveal there at 16.5 s,
4.8 s after Postcard's code arrived, but it also stalled Postcard's shadow
worker. Measured again on 2026-12-13 the same way, Postcard's own
deadline fired 4.0 s after its code arrived, and the reveal correctly
waited for that notice. Without the stall, the page was ready 0.8 s after
the code arrived. The reveal had mounted only 1.3 s before the code
arrived, so the hold never engaged.

That visit was slow because of the order of requests. The reveal lived in
the room stage's chunk, so React asked for Postcard's code only after the
stage's 31 files had arrived. The reveal now has its own 5 KB module, and
App starts a page's code beside it (`apps/lab/src/lib/lazyPage.ts`). In
three interleaved blocks, the page was ready at 11.9 to 12.0 s, against
12.7 to 13.0 s before. Starting the code beside the reveal saved 0.2 to
0.4 s of that. The case `postcard-slow-network` fails when the page's code
is requested after the reveal's code has arrived.

## D4. What the async hold covers

Decision #76 holds a Surface presenter hidden until its first material's
pipelines are built asynchronously. Other meshes in the same canvas build
with the blocking call. Knobs, inside a `SurfaceCanvas`, makes 9 blocking
builds after its first draw, mostly for meshes that are not Surfaces.
Light builds everything with the blocking call, but it runs its own
renderers, so no `SurfaceCanvas` option reaches it.

| Option | Behavior | Cost |
|---|---|---|
| A. Surface presenters only, as today | Lamps, rooms and other meshes freeze frames on their first draw | None now |
| B. Every mesh in a SurfaceCanvas | The canvas holds each mesh until its pipelines are built | The compiler's stand-in logic (`surfaceCompile.ts`) must cover materials it does not know, such as app shaders and post passes |
| C. An opt-in per mesh | The app marks meshes to hold | Each app has to know which meshes compile slowly |

Recommendation B. A blocking build stops frames for the whole page,
whoever owns the mesh. Whether `surfaceCompile.ts` handles every three material
correctly is unverified.

## D5. Material changes after the lift

`useSurfaceCompiled` does not hold a material replaced after the first
draw (`surfaceCompile.ts:281-284`). On Bench, switching to Oil-slick
foil stopped frames for 250–350 ms cold.

| Option | Behavior | Cost |
|---|---|---|
| A. Keep drawing the old material until the new one is built | The new look appears 0.6 s or so later on a cold cache, with no freeze | Two materials alive during the build. The change lags the input that caused it |
| B. Keep #76 as it is | The change shows on the next frame after a freeze | The measured freeze |
| C. Require `Surface.Prewarm` for every look a page can show | No freeze for prewarmed looks | The developer must list every look. Tweak panels that cross a shader threshold still freeze |

Recommendation A. A late change is a smaller fault than a stopped page,
and it matches how a browser swaps an image after decoding it. The 0.6 s
figure is the promise latency of Bench's cold async builds, used as an
estimate. The real wait is unmeasured.

## D6. Eager or lazy

| Option | Behavior | Cost |
|---|---|---|
| A. Eager by default, `loading="lazy"` to opt in | Every Surface prepares at mount. A lazy one starts near the viewport | A long page builds everything at once |
| B. Lazy by default | Surfaces out of view wait | A Surface scrolled into view shows its page look while it prepares |
| C. Eager only | No control | Long pages pay for content the user may never see |

Recommendation A, with a margin of 50% of the viewport, as CSS
Containment suggests for `content-visibility: auto`. Images and iframes
also default to eager. Every scene measured is in the first viewport, so
no measurement here shows the cost of eager loading on a long page.

## D7. The readiness API

| Option | Cost |
|---|---|
| A. loading-spec's `<Loading onLoaded late independent>` and `useLoadingWait`, amended as the README says | Already specified, unbuilt |
| B. A promise per Surface, like `img.decode()` | Callers must collect promises across components |
| C. Suspense | A suspended subtree has no page presentation to show. loading-spec already rejects it |

Recommendation A. B can come later as a thin layer over the same Shown
state if a caller needs one Surface.

## D8. Deferred: route preloading and priority

Two controls a browser offers have no measured need yet.

- A `preload` function that starts the adapter, device and finish builds
  before a route renders. On loopback the page painted early, and the
  cost was compile time, which starts once a canvas exists. A real network
  could change that.
- A `priority` prop, like `fetchpriority`. No measurement showed two
  Surfaces competing.

A throttled first visit did not show the need for `preload` either.
At 100 KB/s with 300 ms latency (m2, 2026-12-13), Postcard was ready
0.5 s after its code arrived, and the code took 11.4 s to arrive.

Recommendation: build neither until a measurement on a real network or a
long page shows the need.
