# Decisions: density and the pixel grid

Rules for how densely a capture rasters its box and where its texels land on the device pixel grid: the backing store, the density laws and the pixel-grid snap. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="15"></a>

## #15 — The backing store floats inside a density band and is cut exact at rest

A capture canvas is not re-cut on every resize. `storeForBox` keeps the current store while its density (store size over box size, per axis) stays within a factor of 1.4 of the requested density. It cuts a new store only when an axis leaves that band. The CSS box always follows the layout exactly.

Writing `canvas.width` clears the canvas, and the refill lands after the frame that asked (platform.md #12). A store cut every frame would upload a blank canvas every frame. The source settles itself, so every binding gets it. 100 ms after its box and density last moved, it cuts the store exact and asks for a `rest` paint; `resettle()` does the same at once. Without it, a /gpu form grown to 111.5 px in the scene kept a 111-row store, and its focus ring drew 1,012 dark pixels against 1,304 on the page (2026-12-05, `gate:gpu`). A re-cut copies the old raster into the new store before the repaint, so no blank frame shows.

<a id="21"></a>

## #21 — The kernel owns the density laws, and no store exceeds the texture limit

Scenes compute texel demand with the kernel's `texelDemand` instead of copying it. Flight's schedule and supply laws (`densityScheduleStep`, `densitySupply`) live beside Flight (#32) and map its gesture modes onto two flags, `returning` and `frozen`.

`MAX_TEXTURE_EDGE` (4096) is the one texture edge limit. Callers cut a requested density with `clampScale` over both axes. `createCaptureCanvas` grants each density request against the current box, so no store edge exceeds the limit, and grants again when the box or request changes. `scale()` and `rasterScale()` report the granted density.

<a id="22"></a>

## #22 — The kernel owns the pixel-grid phase law

A Surface texture is a capture of its own box, so its texel grid is the Surface's pixel grid. A Surface origin off the display's pixel grid blurs all of its text: an offset of 0.16 px cut edge energy to 0.841 of the native HTML. `pixelGridSnap` in `packages/core/src/mapping/pixelGrid.ts` pins the top-left corner to a whole device pixel and the projected footprint to the texture's exact texel count. The corner is the box's own top-left rounded to the nearest device pixel, which is where the page paints the box and where a capture puts its content. A footprint anchored at its centre lands a device row off whenever the box covers a fractional number of device rows: measured 2026-12-04 in headless Chrome 159 at device scale 2, a form 111.75 CSS px tall differed from its page pixels in 8,110 pixels anchored at the centre and in none anchored at the corner.

The corner is rounded on the page's grid, not the canvas's. A canvas can start between device pixels, and the browser draws it from the device pixel nearest its corner, so the snap takes the canvas's own rounding back off. `viewLeft` and `viewTop` carry the canvas's client rect; a binding whose viewport is the window passes neither. Measured 2026-12-04 in headless Chrome at device scale 1, a form in a canvas half a pixel below a whole pixel drew 724 focus-ring pixels against the page's 1,304 when its corner was rounded in the canvas, and matched the page in every pixel when rounded on the page. `gate:gpu` runs that case on both engines.

Consumers apply the snap where they use the pose, never to the source trajectory. The consumer decides when the Surface is at rest, and tilt stays with the consumer. `npm run probe:sharpness` checks sharpness against native HTML.

<a id="44"></a>

## #44 — Native text clarity is the default

The renderer follows the native device pixel ratio unless the caller sets a limit or a lower `quality` level (#83). Captures start at native density and follow display and browser-zoom changes. Each source tracks density per axis: `scale()` reports the larger axis and `rasterScale()` reports both. Presenter demands combine by the maximum on each axis. The source runtime allocates mipmaps only for a pinned resolution or a capture at half scale or less. A density change cuts the requested backing size exactly; the band in #15 applies only to layout changes.

Flat, stationary, directly mapped Surfaces get the pixel-grid correction (#22) in their render matrix only. A `/gpu` Surface placed by `match-dom` gets it whenever its pose equals the page placement exactly, authored or not, as that is where the page painted it; `pixelSnap` decides for any other flat pose. Authored lab poses rest exactly there (2026-12-05), so no tolerance. A snapDOM raster lands at the density the store was cut at, as the native replay does, not at store ÷ box, which stretched a fractional box's content into the store's extra half row. `gate:gpu` compares the scene copy of a fractional-height form with its page pixels on both engines. Physics poses stay exact, and moving or warped geometry stays unsnapped. Stationary text keeps 0.95 to 1.05 of native edge energy over the same content and crop (`probe:sharpness`, `probe:postcard-sharpness`, `probe:scene-sharpness`).
