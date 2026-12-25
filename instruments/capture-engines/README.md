# Capture engines

`npm run gate:capture-engines` runs the same rules against each capture engine's real rasterizer. The unit tests run them against a stand-in, which says nothing about pixels. CI does not run this gate.

Each engine must:

- draw the DOM's colors to within 4 levels per channel
- paint nothing over 2 s while the content is still
- turn eight changes made in one task into one paint, or at most two
- park its host at the asked-for size, where it takes no pointer events
- name the new box after a resize, and cut its canvas to that box after `resettle()`

HTML-in-canvas must also place four colored quadrants correctly at twice the density. One case checks that a copied CSS animation keeps its clock.

Both engines must then draw the same content the same way. The fixture holds what a cloned subtree loses: a `::placeholder` styled from outside, a checkbox drawn with pseudo-elements, a font from a stylesheet on another origin, an inset outline and shadow, and an image. It is compared at rest, and again when a resize leaves the canvas at another size than the box. The comparison averages 4 × 4 px blocks, because the two engines antialias edges differently. The run fails if the outside font or the image did not load.

Without HTML-in-canvas the gate warns and checks snapDOM alone, unless `STRICT_CAPABILITY=1`. When the two engines differ, it saves four PNGs and prints their folder.
