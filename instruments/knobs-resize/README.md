# knobs-resize

Checks that physical Knobs hardware stays on the live DOM layout through
each resize step, including the one-column to two-column breakpoint. Run
`npm run gate:knobs-resize`. It compares the slab geometry with the measured
panel box and projects both the DOM hue marker and the matching marker in the
Three.js scene. The allowed offset is fixed depth parallax; an anchor from the prior layout is a
large jump and fails the gate. Each sample waits for the first frame the canvas
draws after the change, not a fixed number of animation frames: a canvas on a
slow GPU skips frames while two are unfinished (decisions.md #116).

After resize, the gate changes UV coordinates, triangle indices, and position
attributes. Anchors must follow in-place updates and replacement attributes
whose version counters restart. These geometry checks use a numerical tolerance
of 0.000001 local units, separate from the existing screen-space drift budget.
The 2026-10-11 run measured a maximum error of `6.4e-14` local units;
the original UV cache failed the same check by 533 units.

`node instruments/knobs-resize/anchor-sampling.mjs 2c893a9` compares current
interior UV sampling with that Git revision. It alternates seven measured runs
after warm-up, using 15,000 points on 800 triangles. This is a local CPU
benchmark, not a frame-rate or browser acceptance check.
