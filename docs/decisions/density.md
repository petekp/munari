# Decisions: density and the pixel grid

How densely a capture rasters its box, and where its texels land on the device's pixels. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="15"></a>

## #15 — The backing store is cut exact at rest and floats inside a density band while its box keeps moving

A resize that starts from rest cuts the capture's store exact at once. While the box keeps moving, `storeForBox` keeps the current store as long as its density stays within a factor of 1.4 of the requested one on each axis. 100 ms after the box and density last moved, the source cuts the store exact and asks for a `rest` paint. `resettle()` does the same at once. The CSS box always follows the layout exactly.

Setting `canvas.width` clears the canvas, and the repaint lands after the frame that asked (platform.md #12), so a store cut on every frame would upload blank. Holding the store through a resize from rest was rejected: the copy stayed soft until the settle.

A cut copies the old raster into the new store first, so no blank frame shows. The copy moves the paint to where a fresh paint of the new store will lie (`replayPlacement`, platform.md #55), and repeats its last row and column into any new strip. A snapDOM raster is asked for at that pitch and drawn at that corner.

`paintPlacement` reports the box's corner, the pitch its content lies at, and its footprint, the texels cut for the box over its CSS size. A carry moves content by the pitch. Each sampler maps the box onto the footprint, to which the pixel-grid correction (#22) pins a flat pose. Mapping at the pitch instead misplaces a box with a fractional size.

The box keeps its fraction, and only the store is rounded. `roundDevicePx` (`packages/core/src/mapping/devicePx.ts`) rounds each device length as the page does. Rounding the box to a whole CSS px first cut a 214.17 px form's store to 642 rows at 3x, where the page draws 643. A ResizeObserver entry is not used as a size, because Chrome rounds its lengths down to 1/64 CSS px, so `/gpu` reads the computed size when an entry arrives. The root of a snapDOM picture is cut to the store's texels (`snapdomSvgSize.ts`), not stretched to them. Its HTML carries the scale, because WebKit drops a `viewBox` scale from positioned HTML (platform.md #59). Where WebKit would misplace the picture's shadows, it is first drawn into a bitmap of the same size (`snapdomSvgShadows.ts`, platform.md #61).

`captureRecut.test.ts`, `rasterizedResettle.test.ts` and `gate:knobs-resize` check this, with `probe:resize-sharpness` and `probe:native-pitch` by hand. The carry on `/gpu` is checked only through `paintPlacement`. On a slow CI runner the gate can hold no store, and it then prints UNVERIFIED ([#112](project.md#112)).

<a id="21"></a>

## #21 — The kernel owns the density laws, and no store exceeds the texture limit

Scenes compute texel demand with the kernel's `texelDemand` instead of copying it. `MAX_TEXTURE_EDGE` (4096) is the one texture edge limit. `clampScale` cuts a requested density over both axes, and `createCaptureCanvas` grants each request against the current box, again whenever the box or the request changes. `scale()` and `rasterScale()` report the granted density. `captureEngines.test.ts` and `lodTier.test.ts` check this.

<a id="22"></a>

## #22 — The kernel owns the pixel-grid phase law

A Surface whose origin is off the display's pixel grid blurs all of its text. `pixelGridSnap` in `packages/core/src/mapping/pixelGrid.ts` pins its top-left corner to a whole device pixel and its projected footprint to the texture's exact texel count. Anchoring at the centre was rejected: it lands a device row off when the box covers a fractional number of rows.

The corner is rounded on the page's grid, not the canvas's. A canvas can start between device pixels, and the browser draws it from the nearest one, so the snap takes the canvas's own rounding back off. `viewLeft` and `viewTop` carry the canvas's client rect. A binding whose viewport is the window passes neither.

Consumers apply the snap where they use the pose, never to the source trajectory, and decide when the Surface is at rest. `pixelGrid.test.ts`, `surfacePixelSnap.test.ts` and `gate:gpu` check this, with `probe:sharpness` by hand.

<a id="44"></a>

## #44 — Native text clarity is the default

The renderer follows the native device pixel ratio unless the caller sets a limit or a lower `quality` level (#83). Captures start at native density and follow display and browser-zoom changes. Presenters' demands combine by the maximum on each axis. `scale()` reports the larger axis and `rasterScale()` both. The source allocates mipmaps only for a pinned resolution or a capture at half scale or less. A density change cuts the store exactly, because the band in #15 applies only to layout changes.

`resolution="auto"` asks for the exact device scale on both bindings, and again when that scale changes. `CaptureContent` and `useElementCapture` do the same. Starting from the list of density tiers was rejected: a device scale of 1.25 then got a store cut at 1.5.

A flat, stationary Surface drawn by one material at its store's density gets the pixel-grid correction (#22) in its render matrix, whatever that material's shader. A `/gpu` pose is at its store's density when the store holds as many texels as the pose covers device pixels. Any other pose is drawn exact, because pinning it to the texel count would resize it. A `/gpu` Surface placed by `match-dom` gets the correction whenever its pose equals the page placement exactly, and `pixelSnap` decides for any other flat pose. Physics poses and moving or warped geometry stay unsnapped.

A scene that passes a numeric `resolution` reads the ratio with `useSurfaceDevicePixelRatio`, which renders again when the ratio changes. `window.devicePixelRatio` read at render goes stale.

`gate:gpu` checks both bindings' stores at device scale 1.25 and after a change to 1.75. By hand, `probe:pad-mesh` checks placement, `probe:scene-density` checks Genie and Flight, and `probe:sharpness`, `probe:postcard-sharpness` and `probe:scene-sharpness` hold stationary text to 0.95–1.05 of native edge energy.

<a id="121"></a>

## #121 — A client point maps onto the scene from the canvas's own rect

The scene's origin is the centre of the canvas, which is the centre of the window only when the canvas covers it. `screenToPlane` and `planeToScreen` take a `CameraViewport`: the canvas's client rect, the camera distance that makes z = 0 that rect, pixel for pixel, and the camera's place over it. That place is the canvas's center, except in a `/gpu` canvas longer than the window (#151). In a `/gpu` frame it is `ctx.viewport`. A pointer handler on either binding calls `getCanvasViewport(canvasId)`, which reads the rect when called. It is `null` while the canvas has no renderer or no area, and when the name matches no canvas or several. For an orthographic camera `cameraZ` is `Infinity` and `planeScale` is 1 on every plane.

A cached rect was rejected, React Three Fiber's `size.left` and `size.top` included, because it goes stale when a layout shift moves an idle canvas.

Lab scenes and registry behaviors are copied into other projects, so none of them reads the window's size. Code outside the canvas tree keeps client coordinates and converts them inside it. The lint rules `lab-scenes/no-window-size` and `lab-scenes/no-r3f-size-offset` enforce this. A size that really is the window's, such as the bounds of a `position: fixed` handle, carries a disable comment with that reason. `camera.test.ts` and `gate:gpu`'s canvas viewport case check the mapping.

<a id="129"></a>

## #129 — A Surface's capture scale is a public read, and only a pose placed for the draw proposes one

`useSurfaceCaptureScale(surface?, part?)` on the root entry returns the density a part's source was granted on each axis, in texels per CSS pixel, or `null` before it has a source. `/gpu` returns the same from `SurfaceTexture.captureScale()`. A Surface drawn 1:1 is sharp when this equals the canvas's pixel ratio, so a developer can tell a low-resolution capture from a blurred draw.

It reads the granted density, not the last paint's store over its box, which still reports the old scale after a cut and is `null` before the first paint. The hook renders again only when the scale changes, never on a paint.

A mesh proposes a density only from a pose that a frame placed for the draw. On the root binding, the draw before the paint (#126) runs no frame callbacks, so a new mesh is still at its default pose there, and a resized one shows its old pose with its new size. Either would propose a wrong density for a frame or more. So every draw skips a mesh that no frame callback has placed, and the draw before the paint proposes for no mesh. It still aligns each mesh that a frame has placed to the pixel grid. The `/gpu` draw before the paint runs a whole frame, so it needs neither guard.

`probe:lift-cover` checks both cases, and CI runs its faults `root-paint-draw-density` and `root-unplaced-density`. `surfaceCaptureScale.test.tsx` checks the hook.
