# Glass effects

`npm run gate:glass-effects` measures the real Glass SDF renderer with a fixed
camera, clock, and checkerboard. Repeated and reset images must match exactly.
A fixed-age ripple must change at least 1% of the sampled field by more than
12/255 in a color channel. A nearer green panel must own the overlap with a red
panel; deliberately sorting by radial distance must turn that overlap red.

The controls operate on the served scene, without forcing presentation receipts.
Each capture waits for a canvas draw that held no object back for its pipelines
(decisions.md #81); `heldFrames` in the results counts the draws it skipped.
Glass draws on demand, so each capture requests the frames it waits for, and the
probe's pinned clock also sets the shader's time.
`GLASS_EFFECTS_OUTPUT` selects artifacts. This checks visible ripple contribution
and panel ordering. It does not establish every ripple parameter, retirement,
glow, or input behavior. CI membership is unchanged.

The [Glass performance probe](../glass-performance/README.md) measures per-pass
CPU and GPU cost, with explicit density and antialiasing counterfactuals. Its
fixed-image negative control detects an omitted panel; its timings do not
measure upload completion or display presentation.
