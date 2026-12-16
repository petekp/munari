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
