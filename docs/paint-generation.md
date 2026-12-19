# Keep texture attachments on one paint generation

A responsive hybrid has five distinct states:

1. Live layout is what the DOM measures now.
2. Painted raster is the source canvas content identified by its successful `DomPaintReceipt`.
3. Uploaded texture is the paint sampled at Three's upload boundary.
4. Drawn frame is the uploaded generation used by a presenter.
5. Presented framebuffer is the qualifying color-writing draw accepted at the presentation boundary.

Do not attach scene objects measured from live layout to an older texture.
Use `Surface.Anchor` and `useSurfaceAnchorSet()` for ordinary Surface
content. Each paint measures every `data-munari-anchor` box at the instant it
reads the DOM, and its `DomPaintReceipt` carries those boxes in `anchors`
(a `SurfaceAnchorReading` whose status is `measured`), beside the
`paintedSize` they are normalized to. The binding hands out the
anchors of the paint drawn on the mesh, so `useSurfaceAnchorSet()` returns
anchors and painted size from that one paint (decisions.md #136).
Anchors are normalized unmirrored source UVs. Keys reject selector-order
drift when controls are inserted or reordered.
Position follows the Surface projection; physical hardware size stays in
independent CSS or world units.

The lower-level DOM source offers `currentPaint()` and `subscribePaint()`.
`FrameSurface` offers `onFrameDrawn` and `onPresented` for caller-owned frame
sources. Ordinary `Surface` has semantic lifecycle callbacks, not an
`onPainted` or `onPresented` prop. Do not mix these interfaces when collecting
evidence. The [system model](system-model.md#keep-the-observable-facts-separate)
explains what each boundary establishes.

Custom capture pipelines read the same `anchors` field from
`currentPaint()` or `subscribePaint()`, and `surfaceAnchorSet` from
`/advanced` picks a required set out of a receipt. A key named twice or left
empty makes the reading `invalid`, flat or tilted, and so does a client box
the measurement cannot explain, such as one under `zoom`. Content read under
a rotation, skew, mirror or perspective, such as a tilted Surface's native
pointer pose, reads `unmeasured`: the boxes exist, but that paint could not
place them. Translation and positive scale are undone. The binding keeps the
last set through an `unmeasured` paint and clears it on an `invalid` one. A missing
required key yields no set: the set is one transaction, never a partial one.
