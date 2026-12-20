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
The baseline is read once three drawn frames agree on every anchor, because
the resize's last layout reaches the anchors a commit or more after its drawn
frame. A failure names the anchor that missed, its expected and actual
position, and the slab size at the start and at the failure.

After the sweep, the gate drags the grip continuously, one animation frame
per move, in 30 px and then 12 px steps across both breakpoints. In every
frame that draws the face shade, each hole's centre must stand within 1
device px of the readout window it frames. The sweep above cannot see this:
it reads each step once the receipt has caught up with the layout. Read in
the shade's own `onAfterRender`, a row describes the geometry and matrices that
draw used. The check needs at least 20 drawn frames over 8 widths, and at
least one frame where a window's live-layout correction exceeds 1 px, which
shows the receipt trailed the layout. With the shade cutting holes from the
receipt, as before the fix, it failed: 32 of 132 drawn frames put a hole
more than 1 device px off its window, the worst by 310 (M2, Chrome 159,
DSF 1, 2026-12-19). It checks centres, not hole size, and takes the readout
window mesh as the drawn window.

The same frames check that every readout window and dial ring samples the
face where it stands. The centre of its uv box, placed on the face through
the face plane's uv, must land within 1 device px of its centre. The face and
these emitters sample the capture with raw uv, so a sample that lands there
shows the face under the emitter. With the emitters sampling at the anchor
receipt's uv, as before the fix, it failed: 32 of 130 drawn frames had an
emitter more than 1 device px off, the worst by 387 (M2, Chrome 159, DSF 1,
2026-12-20). It checks centres, not sample size.

The drag holds still for 12 frames after each leg, past the capture's 100 ms
settle, so the store is cut exact while the box stands still (decisions.md
#15). On every frame that shows
a paint of the current layout, the face's uv rect, read from its texture's
`repeat` and `offset`, must reach at most 1 store texel past the store's edge.
A frame shows the current layout when the readout windows' live-layout
correction is under 0.01 CSS px; the readout anchors ride the same paint
receipt as the face's pixels. A frame showing an older paint is not judged,
because a box that grew since its paint maps past the paint's edge. A store
the band held is one that differs from the exact cut of its box, at the
density of the last frame, drawn 250 ms after the drag. The gate fails when
re-cuts out of such a store happen and none is followed by a judged frame. A
runner that draws further apart than the settle may never hold a store; CI's
held none in 76 re-cuts. When no re-cut leaves a held store, the gate prints
the carry check as UNVERIFIED and leaves the verdict to hardware (decisions.md
#15). Against the code before the fix it failed: with native capture, 4 of
123 judged frames sampled more than 1 texel past the store, with snapDOM 21
of 53, the worst by 60 on both. With the fix both sampled 0.00. Each drag
re-cut the store 14 times, 11 of them out of a held store; native judged all
11 and snapDOM 7 (M2, Chrome 159, DSF 1, 2026-12-20). It checks the uv the binding set, not the pixels drawn
there. The log line also reports the unfiltered worst and how far the uv
rect's edges stand from the store's on either side.
`KNOBS_RESIZE_CAPTURE=snapdom` runs the gate with snapDOM capture.

The gate then checks the panel's own frame at 1200×820:
- A press on the carry handle that moves 6 px, inside the 8 px click radius,
  must leave the panel within 2 px of its rail. Each step waits two frames,
  so the scene sees the press. A panel that counted the press as a carry
  stayed where it was thrown.
- A carry held past the right edge must rest against it. Over 40
  consecutive frames the slab's tilt may vary at most 0.002 rad and its right
  edge at most 1 px, and the edge must stand within 20 px inside and 2 px
  outside the viewport's edge.
  A slab knocked against the wall each frame shows as tilt, even when its
  centre barely moves.

It reloads at 1200×480, where the one-column panel is taller than the window:
- The panel must open in two columns, 512 px wide and under 500 px tall.
- A wheel over the art must scroll the page.
- Focusing the resize grip with the page at the top, and the carry handle
  with the page at the bottom, must bring each drawn control inside the
  window.
- Tab from the last switch must reach the resize grip, which comes after
  every control.
- End and then Home on the focused grip change the panel between two
  columns and one. The grip must be in view after each key.
- Every position is read once the slab has stood still for ten frames, not
  after a fixed wait, because a software-rendered runner draws slowly.

It reloads at 390×844, a phone:
- The panel must open as wide as the window less two 26 px insets.
- The art's box must be the room above the panel.
- Every dial and switch must be drawn inside the window and below the art.

The resize sweep also checks that its first step, 70 px right of the press,
narrows the 320 px panel to 250 px: widths are measured from the press, not
from the first move. The grip is on the lower-left corner and the right edge
stays still, so at every step between the width limits the drawn grip must
stand within 12 px of the hand. A grip on the still edge misses by the hand's
whole travel, up to 240 px.
