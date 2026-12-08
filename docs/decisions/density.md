# Decisions: density and the pixel grid

Rules for how densely a capture rasters its box and where its texels land on the device pixel grid: the backing store, the density laws and the pixel-grid snap. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="15"></a>

## #15 — The backing store is cut exact at rest and floats inside a density band while its box keeps moving

A capture canvas is not re-cut on every resize. A resize that starts from rest cuts the store exact at once. While the box keeps moving, `storeForBox` keeps the current store as long as its density (store size over box size, per axis) stays within a factor of 1.4 of the requested density, and cuts a new store only when an axis leaves that band. The CSS box always follows the layout exactly.

Writing `canvas.width` clears the canvas, and the refill lands after the frame that asked (platform.md #12). A store cut every frame would upload a blank canvas every frame. The source settles itself, so every binding gets it. 100 ms after its box and density last moved, it cuts the store exact and asks for a `rest` paint; `resettle()` does the same at once. A re-cut copies the old raster into the new store before the repaint, so no blank frame shows. That one frame shows the old paint at its own size. The copy keeps the paint's texels, rescaled only when the density moved, and repeats its last row and column into any new strip. The source reports where the paint lies in the store (`paintPlacement`), and each sampler maps the box onto it: the texture's `repeat` and `offset` on the root binding, the frame's origin and share of the texture on `/gpu`.

Measured 2026-12-07 on an Apple M2 in Chrome 159 with `probe:resize-sharpness`, for a form grown from 111 to 111.5 px in the scene, on both bindings and both engines:

- When the band also held the store through a resize from rest, the copy kept a 111-row store until the settle cut at about 110 ms. Every frame from the new paint to that cut drew 3,597 px off the landed page, with the focus ring at 1,012 of 1,304 dark pixels.
- Cut exact at once, the first changed frame holds the carried raster. Stretched over the new box, it drew 2,682 to 2,920 px off the landed page, with the ring at 1,016 dark pixels. At its own size it draws 318 px off on `/gpu` and 1,633 on the root binding, with the ring at 1,304, as on the page. `probe:resize-sharpness` fails when that ring is off by more than `RING_SHARE`. Every frame after it matches the landed page.
- The resize still cuts the store once, about 100 ms earlier, and the recorded frames stayed 16.7 ms apart through it. A continuous resize cuts once more than before, at its start; no probe counts that cut.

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

A flat, stationary Surface drawn by one material at its store's density gets the pixel-grid correction (#22) in its render matrix only, whatever that material's shader. A custom material that samples `surface.map` draws the same texels as the default material, so it needs the same correction: a 300 × 200 px card 0.25 CSS px off the device grid drew its custom material on 6,645 device px that differ from the page unsnapped, and on none snapped (Chrome on an Apple M2, 2026-12-07). `probe:pad-mesh` checks that placement. A `/gpu` pose is at its store's density when its store holds as many texels as the pose covers device pixels at its depth and scale, within the rounding of an exact cut; any other pose is drawn exact. The correction pins the footprint to the texel count, so without that test a store at another density resized the Surface: at DPR 1.25 a `/gpu` form at its page placement with a store cut at 1.5 drew 480 × 166 device px against the page's 400 × 138 (Chrome on an Apple M2, 2026-12-07). `resolution="auto"` asks for the exact device scale on both bindings, and asks again when the scale changes, as on a zoom or a move to another display. When `/gpu` seeded 'auto' from the tier list instead, DPR 1.25 got that 1.5 store, and the scene copy of a 320 × 110.4 px form differed from the page on 2,440 px with native capture and on none at the exact scale (same machine and date). `gate:gpu` checks both bindings' stores at device scale 1.25 and after a change to 2. A `/gpu` Surface placed by `match-dom` gets it whenever its pose equals the page placement exactly, authored or not, as that is where the page painted it; `pixelSnap` decides for any other flat pose. Authored lab poses rest exactly there (2026-12-05), so no tolerance. A snapDOM raster lands at the density the store was cut at, as the native replay does, not at store ÷ box, which stretched a fractional box's content into the store's extra half row. `gate:gpu` compares the scene copy of a fractional-height form with its page pixels on both engines. Physics poses stay exact, and moving or warped geometry stays unsnapped. Stationary text keeps 0.95 to 1.05 of native edge energy over the same content and crop (`probe:sharpness`, `probe:postcard-sharpness`, `probe:scene-sharpness`).

A scene that passes a numeric `resolution` sized from the display reads the ratio with `useSurfaceDevicePixelRatio`, exported from the root entry and from `/gpu`, which re-renders the scene when the ratio changes. Read from `window.devicePixelRatio` at render, the number waits for an unrelated re-render: after a change from 1 to 2, Genie's minimized window captures stayed 305 and 465 device px wide, at scale 1 (m2, Chrome 159, 2026-12-07). `probe:scene-density` checks that Genie's captures and Flight's card density double after the change, and that both stay at the old scale when served reading the ratio at render.
