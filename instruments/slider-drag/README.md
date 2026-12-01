# slider-drag

Local gate: a drag under traveling glass, pressed with a real mouse.
`npm run gate:slider-drag`.

Drives the lab's slider scene (`?scene=slider`), a 5,000ms trim track
magnified by the fisheye law — with the anchor's owner changing hands
on grab: hovering, the lens follows the cursor; holding the thumb, the
lens rides the THUMB, so the magnified ruler travels with the scrub
while the value maps 1:1 from the hand (plus the grab's own offset, so
a press never teleports the value). The scene's `window.__slider`
probe computes expected points from the law and the live panel rect;
the runner presses, drags, and releases.

The judged clauses: a flat-lens grab and drag releases at the
predicted value (liveness), a press at the thumb's displaced position —
58px off flat, four thumb widths — grabs it (a flat-pose raycast hits
bare rail), the warped drag releases exactly at valueAtPress + Δpx
with the grab offset holding through the anchor handoff, the lens's
focus sits ON the thumb after every drag (the riding check — a lens
left where the cursor was fails it), the held glass never collapses
mid-scrub, a press at the thumb's FLAT position under the warp grabs
nothing and moves nothing (the counter-clause), and the real-user
path — hover in, grab at the lens's own fixed point, scrub — lands the
same predictions. The drag itself never touches the relay: trusted
window moves drive both the value and the focus.
