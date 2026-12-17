# lab-interactions

Checks the real public lab routes through a capability-enabled browser. `npm
run gate:lab-interactions` tabs into Workspace content, clicks its captured
checkbox, recovers camera control after a panel drag, and checks Glass, Knobs,
Optics, and Explode pointer paths. It then deletes two Flight cards and checks
their column counts, moves cards with the keyboard (including a Move requested
from a floating card, a second request that replaces the first, and each way
to cancel a deferred request), and follows the reduced motion preference. Its
airborne cases put two cards in the air at once and press where they overlap,
press outside a floating card with a mouse and a finger, open Move on a
floating card, press Move twice, Tab away while a Move waits, delete a card
whose Move waits, open Move while another card crumples, add content the scene
refuses to a card it deletes, and flick a card toward the other column with a
mouse and a finger. `LAB_FAULT=<name>` serves the lab with one of those
behaviors broken (`sourcePatches.mjs`), and `npm run gate:fault --
lab-interactions <name>` passes only when the case `faults.mjs` names catches
it. CI runs one fault per card behavior; `ci.yml` names them. Each Flight step
reports as one case named for its function in `flight.mjs`. Flight liftoff,
landing and the crumple shadow belong to `gate:gpu-flight-handoff`. It also
samples every frame of Logo's two renderer handoffs, from before the switch to
3D until the page has shown its letters for 30 frames after the switch back,
and fails on a frame that shows neither the page letters nor the canvas. On
Genie, with touch emulation, it taps a window's minimize lamp and drags up
from its dock tile. The window must leave the dock before the finger lifts and
land back on the desk. At four phone sizes (375x548, 360x640, 390x844 and
320x568) it steps through every catalog demo with the bar's Next control and
fails when the demo bar is taller than 89 px, one control row and two
instruction lines, or when the demo frame stops short of the viewport's
bottom. With touch emulation it reads the element under each point of the
site bar on a tablet (1024x768) and the home header on a phone (390x844), and
fails when a control takes taps across less than 44 x 44 px or when another
control takes taps on its own box. Why's contents, whose links stack closer
than 44 px, is checked only for the second. Each switch may take up to 30 s: the switch to 3D took 0.4 to 0.7 s on
m2 and 3.9 s on the hosted runner (2026-12-01). This gate is the regression
contract for the lab faults found in manual QA on 2026-08-18. It uses `&bare`,
which can omit scene HUD content; its Explode check proves camera movement,
not interaction with every omitted paint layer.

`LAB_PART=flight` runs only the Flight cases and `LAB_PART=rest` runs the
others; unset runs both. CI runs each part on its own runner, under its own
300 s deadline. `parts.mjs` assigns each case besides `page errors`, which
every run reports, to one part. The gate stops with an error at a case that is
in no part or in both, and fails a run whose part and fault select no case.
