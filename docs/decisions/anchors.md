# Decisions: Surface anchors

Rules for the named boxes in a Surface's content that scene objects stand on. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="136"></a>

## #136 — A paint measures its anchors when it reads the DOM, and a consumer reads them with that paint's size

Each paint measures every `data-munari-anchor` box under its content root in the same call that fixes the box it paints (`beginRead`, `domTextureSource.ts`). Its receipt carries the boxes as source UVs, normalized to the receipt's `paintedSize` from the content root's top left. So `uMin × paintedSize[0]` is a box's left edge in that paint's CSS px.

Two routes were rejected. Reading live layout after the paint gave boxes from a newer width than the pixels. A public read of the latest paint's size ran ahead of the drawn paint, so a consumer mixed two paints.

### The three readings

- `measured` holds the boxes.
- `invalid` means the content itself has no set: a key is empty or named twice, or the root or an ancestor has a computed `zoom` other than 1.
- `unmeasured` means this paint cannot place the boxes. The measurement undoes translation and positive scale. Rotation, skew, mirroring and perspective cannot be undone from a client rect. A root whose client box still differs from its layout box by 1 px or more, a paint with no area, and a read replaced by a newer one are `unmeasured` too.

A carried paint inherits the previous paint's reading.

### What a consumer sees

The binding commits the receipt of the last paint the mesh drew.

- A drawn `unmeasured` paint replaces nothing. The first paint of a new source always replaces the set.
- A drawn `invalid` paint clears the set, so the fault in the content shows. Holding the last good boxes would hide it.
- A set that lacks a required key commits nothing until a paint holds every key or the key is released.

`useSurfaceAnchorSet(names)` returns `{ anchors, paintedSize }` from that one receipt, or null. `Surface.Anchor` stands on the same receipt, and `useCaptureFrame` takes its `anchors` from its frame's.

### Limit

The native pointer route poses the parked host with the mesh's `matrix3d`. So a tilted Surface on that route measures nothing, and its anchored objects hold still during a resize until the route parks. Only a Surface that draws the binding's own unit plane rides the route. Lifting the pose to measure would make it exact, but the measurement would then write a transform the native route owns.

Measuring costs one subtree query per paint, plus one rect read per anchor. Content with no anchors skips the rest.

The resize and anchor-tilt cases of `probe:api-regressions` check this, with the faults `mixed-paints`, `tilt-clears-set` and `invalid-held`, and so does `surfaceAnchorScope.test.ts`. `probe:anchor-measure-cost` times it by hand.

<a id="152"></a>

## #152 — A view draws and hits a region of one uploaded paint

On `/gpu`, one `Surface.HTML` supplies its `Surface.Root` with a retained
tree. Each `Surface.View` places that tree, a named box, or the rectangle
spanning two named boxes in a CSS layout slot. The view samples the
source's texture directly. A second tree would duplicate focus, pointer
capture, and any state the control keeps outside React.

The uploaded receipt supplies both the anchors and their painted size (#136).
The view fits that region into its box and keeps the inverse with the draw.
A click first meets the view's clip and rounded outline. The inverse then
places it on the original content. After reflow, a named control takes the
same relative point within its current box. When the pointer leaves the
view during a drag, the pressed element keeps hearing it (#132).
Removing the view or changing its named region ends the press.

The original Surface owns the handoff. A missing secondary view cannot
hold the page. With `drawInScene={false}`, the views participate as
samplers (#95). A hidden view or a box outside the visible canvas earns no
presentation. The page stays available if no view can present the source.

Quick settings gives each matching row a view. The moving edge of the
panel samples their pixels in the backdrop pass. The active control stays
under the query as its neighbors leave. `probe:surface-view` checks pixels
and input at different scales, including the return to the page.
