# API and rendering checks

These probes exercise the current public API and real lab routes. They do not
change CI membership. Run browser/GPU checks serially.

## Postcard

```sh
npm run probe:postcard
```

The command starts its own local servers and Chrome instances, then closes
them. Set `CHROME_PATH` for a Chrome installation outside the default macOS
location. HTML-in-canvas capability is required; an unavailable path fails
rather than reporting a successful skip. `API_PROOF_OUTPUT` selects the
evidence directory; the default is `munari-api/evidence` under the system temp
directory.

The four checks are separate so their observers do not interfere:

- **Timing:** six lift/return cycles using browser-driven pointer clicks,
  without screencast recording. Fail if an animation-frame timestamp gap
  exceeds two observed frame periods plus 2 ms within one second of a handoff.
  Elapsed callback gaps are also reported. They include where the observer ran
  within a frame and are not treated as compositor-frame timestamps.
- **Companion pixels:** hold the light still and record an image of every
  page frame through six cycles. Programmatic button clicks preserve that
  light position. Compare strips outside the card at each observed handoff;
  fail above 0.5 mean absolute error on an 8-bit channel or a 0.5 single-frame
  spike. A positive-motion check prevents empty/background-only samples from
  passing. Recording-run timing is diagnostic because screencasting adds work.
- **Scrolling:** with the lifted card held flat by a served patch, compare a marker in the actual captured
  postcard against a native marker through fifteen browser wheel events.
  Fail above 1.5 CSS pixels of relative drift. `POSTCARD_CANVAS=fixed` on the
  standalone scroll script is a negative control; it reproduced 12 px drift.
  The holder starts at 240px so neither marker clips during the 180px scroll.
  A spacer below the page gives the wheel room, and the page must move at
  least 150px.
  Lighting overlays are hidden so their tint and halo cannot alter test colors;
  this check measures the postcard canvas's anchoring, not its illumination.
- **Form interaction:** click and type through the scene at 1200 px and 390 px
  widths, add a stamp, return, and assert original-input identity, retained
  value, one stamp, and no horizontal overflow.

`postcard-continuity.mjs` uses browser input in timing mode.
`POSTCARD_TRACE=1` saves a local trace
and CPU profile for diagnosis. Profiling changes timing; use an unprofiled run
for the performance claim. `POSTCARD_CYCLES` changes the standalone cycle count.

The recorded checks use the verified recorder
(`instruments/recordPageFrames.mjs`). Each image is placed by the page frame
its clock strip shows, and a recording that skips a page frame is refused and
made again, up to three times. `POSTCARD_CONTINUITY_FAULT=drop-frame` and
`POSTCARD_SCROLL_FAULT=drop-frame` remove one page frame's images, which must
fail the check. Pixel comparisons concern the named strips and states, not
every pixel in every animation, and they never measure the clock strip.

Some local aggregate runs have written their measurements and then failed during
Chrome teardown. A nonzero exit remains a failed run. Inspect the individual
result files to distinguish a teardown failure from a failed motion or pixel
assertion, then rerun the affected command.

The 0.5 channel limit allows rounding below one channel level and rejects the
measured duplicate or missing shadow. The 1.5 px scroll limit covers
pixel-center rounding and rejects the measured 12 px lag.

## Routes and gestures

`npm run probe:api-routes` loads every current lab route and Candidate study.
It requires the selected route's identity and content, actual capture support,
and no browser errors. Each route then loads again in a second tab of the same
browser and must stay alive for 3 seconds. A first load in a fresh browser
cannot show a crash that needs a warm cache (platform.md #35). This is a load
check, not a pixel-quality verdict. `API_CASES=logo ROUTE_FORCE_HOME=1` must
fail the route check. So must `API_CASES=home` against a dev server of
`caf0518`, through `API_LAB_URL`.

`npm run probe:api-gestures` checks Gravity, Explode and Candidates with real
browser input: Ripple's button must still activate on the click that lifts it,
and Dissolve must carry its figure both ways. Native Candidate and Gravity
cases load with `capture=none`, so they run with no capture engine at all.
Selection and Copy are checked by `gate:gpu-wave3`. The postcard's input and visual contracts
remain in `probe:postcard`.

## Composition, controls, and capture

- `npm run probe:api-targets`: native cross-parent focus, input identity,
  local state, missing targets, and unmount.
- `npm run probe:api-composition-check`: grouped parts, different content,
  cancellation, capture attach/resize/replacement, sampled-source pixels,
  and whole-document/native capture. `API_CASES=sampled-parts
  API_INVERT_SAMPLES=1` must reject the deliberately wrong pixel reading.
- `npm run probe:api-contracts`: Controls motion and delayed-preparation
  focus, native Controls, and shared-capture lifecycle.

These runners start and close their own servers and Chrome instances. `API_CASES`
selects documented case IDs; unknown or empty selections fail. Output records
list the selected and completed cases. `API_PROOF_OUTPUT` chooses the evidence
directory. `API_LAB_URL`, `API_COMPOSITION_URL`, or `API_CAPTURE_URL` can
explicitly select an existing server; record its source revision when doing so.
The scroll and form checks always serve their own patched lab and refuse `API_LAB_URL`.

The interactive servers remain available: `probe:api-composition`,
`probe:api-instance`, and `probe:api-capture`. The instance server's `/`
is a browser-platform experiment; `/surface.html` uses the public Surface API.
Automated checks use the latter. `probe:api-lab` serves the real lab for the
standalone preparation check.

## API hardening

All commands below use Google Chrome. Set `HEADED=1` for visible windows. The
enhanced fixtures require actual capability and close their own servers/browsers.
No command changes CI membership. `API_PROOF_OUTPUT` selects evidence output.
Visible checks preserve the display's native pixel density. `TEST_DPR` explicitly
emulates another density; use headless Chrome for those comparisons so an emulated
low-resolution window is not mistaken for the product's default rendering.

- `npm run probe:api-instance-check`: real clicks, four-corner alignment, state,
  resize and scroll across six canvas/camera cases. Add `LAYOUT_MOVE=1` to verify
  a sibling-only move after 300 ms without a renderer draw.
- `npm run probe:api-lifecycle`: Strict Mode, delayed host, GPU-process loss
  replaced by a new renderer (a replacement lost within 10 s of its creation
  keeps the page HTML in place), host removal/remount, renderer creation failure
  with neither WebGPU nor WebGL 2, and a separate no-flag profile.
- `npm run probe:api-native-pointer`: two different scene poses share one retained
  HTML source; checks clicked targets and source coordinates, native restoration,
  source swap, disabled/inert input, and ref-replaced geometry. Its crossing WebGPU fields compare compositor color with the focused field and typed text for relay and automatic routes, including depth-writing draws, depth-test overrides, and texture fallbacks. `API_SOURCE_ROOT`
  allows a saved revision with the same public API to serve as a negative
  control. To reproduce an older prototype API, use its matching instrument
  from Git rather than adapting old names into this fixture.
- `npm run probe:api-render-passes`: two cameras/two targets, a late pose writer,
  an earlier-drawn companion, teardown and active matrix cost. Add `MATRIX_NODES=256`
  for the larger scene. Budget: p95 <=1 ms and max <=4 ms per matrix traversal.
- `npm run probe:api-preparation`: start `probe:api-lab` first and set `API_PROOF_URL`.
  The Controls input retains its focus/selection pixels throughout sampled delayed
  preparation. The compositor crop budget is mean channel error <=0.5. Native and
  captured pixels use the same display density; this is pixel evidence, not an unrecorded timing
  measurement or a claim that screencast delivers every display refresh.
- `npm run probe:api-capture-cost`: instrument the actual served copy functions in
  Controls, html and body. Selection is not measured: it draws through
  `@petepetrash/munari/gpu` and never calls either copy function. The package gets no profiling globals. Pin
  p95 <=5 ms, max <=12 ms, <=26 copies for 24 event bursts, no idle copies and no
  per-paint consumer React renders. Those are the named fixture workloads only.

The retained-content preparation bitmap preserves native caret, selection, focus,
hover and text that an inert DOM clone cannot paint. The clone reserves layout;
page preparation and scene input share one rig owner and do not race over styles.

## Default text clarity

`npm run probe:sharpness` compares original HTML with its stationary Surface mesh
in headed Chrome at native display density. It saves both images, the raw capture,
actual capture/canvas densities, pixel difference, and text edge energy. The gate
requires 0.95–1.05 of native edge energy over the same content and crop. Set
`QUALITY_LAYOUT=inset` or `QUALITY_LAYOUT=scaled` for offset and non-uniformly scaled
canvas containers, and `QUALITY_CAMERA=orthographic` for the second camera model.
`TEST_DPR=2.5` or `TEST_DPR=3` runs explicit density coverage in headless Chrome.
`QUALITY_NEGATIVE=1` disables raster alignment in the served source and requires
the fractional-origin fixture to lose contrast; it checks the measuring apparatus.

`npm run probe:postcard-sharpness` compares the Postcard demo at rest, then
hides the mesh to prove native HTML is not concealing a failed draw. Run
`probe:postcard` separately to check motion, companion pixels, scrolling, and input.
It serves its own lab, with the lifted card held flat and the lamp held still.
These stationary comparisons do not measure perspective filtering during motion
or every shader. Decision [#44](../../docs/decisions/density.md#44) states the default
density and pixel-grid policy and its edge-energy bounds.

`npm run probe:scene-sharpness` compares a `SceneSurface` label with the same native
HTML at its displayed size. `npm run probe:display-density` uses the running
`probe:api-capture` fixture (`API_CAPTURE_URL`) to emulate DPR from 2 to 3 to 1,
asserting backing dimensions and original capture/content identity throughout.
The viewport also changes by one or two CSS pixels: Chrome 151's CDP override
changes resolution-query matches without sending their change event. This checks
the resize notification path; it does not claim a physical multi-monitor test.

## PR #83 follow-up regressions

`npm run probe:api-regressions` runs three Chrome profiles: 19 cases on the
HTML-in-canvas engine, 17 on snapDOM with CanvasDrawElement disabled, and four
with no capture engine. It checks keyed prepend/reorder/removal with
one mounted counter per item, surviving capture-reader updates in a demand canvas,
continuous resize anchors, focus across a handle swap and return, and content
with ordinary and inline-handler attributes staying in the scene. Source and DOM identities are part of the checks.
`handle-switch` records every page frame of a switch back to a handle that is
already in the scene, and fails if any image shows the page holder. Each run first
shows the holder for one page frame and fails if the recording misses it.

Preparation comparisons cover rectangular, nested, rounded, bordered, transformed
and changing overflow clips, plus explicit clip margins. The native and preparing
screenshots use the same source bounding box and viewport. Box placement follows
the documented device-pixel alignment; displacement controls must be rejected.
Clipping pixels must agree away from native raster edges and excluded form
controls, and a rectangular-clip control must expose missing rounded corners.
Whole-image mean is diagnostic. Visible input must work,
clipped input must not fire, and the preparation clip must be removed at scene
handoff. The resize sweep stays inside the backing-store band and allows at most
1 CSS px of anchor difference from the latest paint while moving, then requires
exact agreement after settling. Decision [#45](../../docs/decisions/surface.md#45) states
the clipping and anchor rules these bounds check.

Set `HEADED=1` for visible Chrome at native DPR, `API_CASES` for a comma-separated
subset, and `API_SOURCE_ROOT` for a saved source revision. The runner writes its
observations and screenshots under `API_PROOF_OUTPUT`. These are minimal API
regressions; the maintained Flight, Knobs and postcard gates still verify the
actual demos.

## Public API, postcard, and text clarity

`npm run probe:postcard` checks the real postcard's handoff timing, companion
pixels, compositor scrolling, and desktop/mobile form input.
`npm run probe:api-targets` checks retained state and focus across layout parents.
The [API instrument guide](README.md) describes these contracts,
the full demo sweep, composition fixtures, and their measurement limits.
These local probes are not added to CI.

`npm run probe:sharpness` compares native HTML with the default stationary mesh,
including inset/scaled canvases and explicit high-DPR cases. `npm run
probe:postcard-sharpness` checks the Postcard demo with a hidden-mesh negative
control. Visible checks preserve native display density; density emulation is
explicit. The API instrument guide lists options and the 0.95–1.05 native text
contrast budget. Motion and handoff budgets remain separate.
The postcard comparison captures only within the current viewport and checks
that its light stays fixed. Beyond-viewport capture can temporarily resize
Chrome and move the light, invalidating a contrast comparison.
`probe:scene-sharpness` covers scene-only HTML. `probe:display-density` checks an
existing capture across display-density changes without replacing its content.

`npm run probe:api-regressions` covers PR #83's keyed target lists, same-canvas
capture-reader removal, continuous resize anchors, handle-swap focus, overflow
clipping during preparation, and content-attribute eligibility.
`dock-in-size-container` docks two Surface parts inside an absolutely
positioned size container, adds a font face in the same task as the moves,
and fails if the renderer crashes in any of four tabs of one browser, or if a
surviving tab docks fewer than two capture canvases (platform.md #35). It runs
on HTML-in-canvas only, and so does `anchor-tilt`, because only that engine's
host rides the native route. `anchor-tilt` tilts a Surface while it rides,
repaints it, and fails if any sampled frame loses the anchor set or unmounts
the anchored child. Then it names a key twice under the tilt and fails unless
the set clears (decisions.md #136). The clipping
cases compare the riding box with the nearest device-pixel rectangle around
the native content, and compare rendered clipping against a native shot.
Form controls and a narrow native-edge band are excluded from pixel equality
because their rasterization differs. Four one-pixel displacement controls and
a rectangular replacement of a rounded clip must fail the appropriate oracle.
Whole-image mean and changed-line fraction remain diagnostics. Use `HEADED=1`
for native-density visual checks, `API_CASES` for a comma-separated subset,
`API_ENGINES` for a subset of `html-in-canvas`, `snapdom` and `null`, and
`API_PROOF_OUTPUT` for local evidence. `API_SOURCE_ROOT` can point at a saved source revision for comparison.
The [API instrument guide](README.md) states the pixel/anchor budgets.
This local command does not change CI membership.
