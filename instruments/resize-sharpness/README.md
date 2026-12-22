# resize-sharpness

Run `npm run probe:resize-sharpness` to score every page frame after a Surface
grows half a pixel in the scene, on both bindings and engines, against the page
it lands on. It records on the platform recorder and must show every page frame
from before the resize to its settle; a recording that skips one is made again,
up to three times, then the probe fails. `RESIZE_SHARPNESS_FAULT=drop-frame`
drops one page frame to check that. After the first changed frame, which may
hold the carried old raster, every frame must match, and one must match before
the 100 ms settle cut. Each case also runs on a form whose outline paints
outside its box, so its capture is padded (decisions.md #97). Device scale 1
only.
