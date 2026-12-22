# Device scale

Where Chrome paints a box and a canvas that start between device pixels, at a
real device scale (`--force-device-scale-factor`) and at Puppeteer's emulated
one (`page.setViewport({ deviceScaleFactor })`). Run
`npm run probe:device-scale`. It prints rows and asserts nothing.
platform.md #39 records the result. A gate that checks device-row placement at
scale 2 needs a real device scale.

## layer-phase

Which styles make Chrome paint an element's content at its layout position
rounded to a device pixel, rather than at the layout's sub-pixel phase, at a
real device scale of 1 and 2. Run `npm run probe:layer-phase`. It places a box
with text and an input at quarter device pixel phases under each style, and
prints the plain box each one matches pixel for pixel. It asserts nothing.
platform.md #51 records the result, and the element copy's placement follows
it (decisions.md #123); `probe:element-capture`'s `layer-*` targets check the
copy against it.

## native-pitch

At what pitch Chrome's native capture replays an element into a canvas at a
real fractional device scale. Run `npm run probe:native-pitch`. At device
scales 1.25 and 1.75 it replays three boxes into canvases whose store is cut
at the device scale and whose CSS size is the box, the exact size, or up to
1% larger, and into canvases cut at densities 1.5 and 2. It prints the pixels
each device-scale canvas differs from the page on, a fit of bar positions
against CSS x, and where the last bars land off the device scale. It asserts
nothing. platform.md #55 records the result beside a fractional box at
device scale 1 that `gate:gpu` measured, where the law differs.
