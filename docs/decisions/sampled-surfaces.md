# Decisions: a Surface's capture in other draws

Rules for showing a `/gpu` Surface's capture through another material. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="95"></a>

## #95 — A Surface lends its capture through `textureRef` and can draw nothing in the scene

A material that shows one document's capture inside another draw reads it from `textureRef`. The ref receives a `SurfaceTexture`:

- `getView(renderer)` returns the capture's view, in its stored sRGB encoding (#5). It returns `null` before the first upload and for another renderer.
- `ready()` says whether a capture has been uploaded.
- `boxRect()` gives the box inside the texture, which also holds the pad (#97) or a paint from an earlier size (#15).

A `kind: 'surface-texture'` slot takes the ref, and its `boxUniform` writes `boxRect()` whenever the bindings are built. Copying the rect in `onFrame` was rejected, because reading anything there redraws the canvas on every scroll.

`drawInScene={false}` makes a Surface that captures, holds, lifts and lands but draws nothing. It has no material, shadow, `onFrame` or scene pointer input, and joins no `SurfaceReveal` section. A second hidden copy captured by `useGpuDomTexture` was rejected for this: the two copies were laid out a row apart, so the landing differed from the page.

### Who presents it

The page may hand its content over only after a submitted frame shows it. A Surface that draws nothing is presented by the draws that sample it: the renderer records which draw is being bound when `getView` is called, and gives that draw's receipt to the sampled Surface. A write-free draw proves the texture can be drawn, and a color-writing draw while the Surface is in `gl` releases the page. With no draw that samples it, the page keeps the content. A Surface that draws itself only lends its texture.

A draw that wrote color while sampling an uploaded capture is a sampler. A sampler leaves in a submitted frame where it is unmounted, no longer presented, no longer drawn in the scene, or draws color without sampling. A culled sampler, one held back by the landing law or a reveal, and a frame never submitted change nothing. When the last sampler leaves, the Surface returns to the page and lifts again. A crossing that comes to rest at the page drops its samplers, so the next lift counts only draws that sample it.

A `drawInScene` change starts the crossing again from the page, at the start of the canvas's next frame so the page and that frame's draw land in one paint. The Surface gives up its material when turned off.

### A draw that binds a placeholder

A dynamic material binds a placeholder when a 2D slot's `getView` returns `null`. Its Surface stays in `lifting` until a draw binds every slot's own texture, or until the 500 ms capture wait passes (#65). Otherwise a return crossing could show the leaving document where the page shows the arriving one. A placeholder does not make the draw a sampler. A video slot is outside this rule, because the video fallback covers it.

### What the sampling material must do

The library cannot enforce two duties:

- Call `getView` for every draw that shows the texture. A color-writing draw without the call counts as no longer sampling it.
- Draw the texture without writing color until the Surface leaves `lifting`. Otherwise the page and the scene show the content at once.

`SurfaceTexture.test.tsx`, `surfaceBoxUniforms.test.ts` and the `sampler` cases of `gate:gpu` check this in CI. `gate:refraction-arriving` checks the Refraction scene by hand.
