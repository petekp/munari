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
it. CI runs one fault per card behavior; the CI workflows name them. It also runs
every tweak panel fault, a quarter on each `gpu-faults` runner
(`tweakPanelFaultShard.mjs`). Each Flight step
reports as one case named for its function in `flight.mjs`. Flight liftoff,
landing and the crumple shadow belong to `gate:gpu-flight-handoff`. It also
samples every frame of Logo's two renderer handoffs, from before the switch to
3D until the page has shown its letters for 30 frames after the switch back,
and fails on a frame that shows neither the page letters nor the canvas.
On a framed Logo page it opens and hides Tweaks with the Enter key, and focus
must land on the button that replaced the pressed one. On
Genie, with touch emulation, a short 360x533 phone must leave every minimize
lamp uncovered and every window above its dock tile. At 360x480, where the
cascade's step sits at its 32 px floor, every window must still end above its
tile, the front two lamps must take presses across their 24 px squares, and
the working window must hold all of its contents, as it must at 320x533, where
its text wraps a line more. At 375x368, a desk too short for the working
window's floor, and on an 844x390 landscape phone, no window may reach below
its tile and the front lamp must take presses. At those two sizes focusing
the working window's controls must not scroll the window. At 844x390 every
titlebar must be on the page, and after that page turns to 360x533 no lamp may
be covered. A window dragged to the desk's bottom at 390x844 must end above
its tile when the page shrinks to 390x550 under the held drag, whether it is
released or let go with Escape, and Escape must put back its offset from
before the drag. Raised 100 px and held through the shrink, it must not pass
the desk's bottom when carried back down. One left there must go back down
when the page grows again after that shrink. Lifted, a drag of it let go with
Escape must put back its offset and lift, and held it must stay under the hand
when the page loses 1 px of height. At 360x480 a back window dragged down and
back up must return to where it started. The click swallow after Escape also
ends at a new press by the same pointer, for a release lost outside the page;
headless Chrome always delivers the release, so no check covers that. At 390x844 each lamp must also take presses
across a 24 px square around its centre, exactly one pulse must sit on the
front window's lamp, and with the page idle the pulse must settle into a still
ring around it. A press on a lamp that Escape cancels must not minimize, even
with a key pressed before the finger lifts, and a titlebar press that Escape
cancels right after a click must not dock by double-click. Then it docks the front window by double-clicking its
titlebar, requires the pulse to be gone, and drags that window up from its dock tile.
The window must leave the dock before the finger lifts and land back on the
desk, and with the dock empty again the pulse must not return. Last it taps
all four minimize lamps, the working window's last. The `genie burst drags`
case sends each Genie drag at once while the page runs a long task, so Chrome
merges its moves into one pointermove. A flick up from a dock tile must
restore its window, and a pull down on its titlebar must dock it. The
`genie settle focus` case drags a restoring window back down onto its tile,
and focus must end on the tile. It then grabs a keyboard-focused minimize lamp down
and lets go with Escape, and focus must end back on the lamp. At four phone sizes (375x548, 360x640, 390x844 and
320x568) it steps through every catalog demo with the bar's Next control and
fails when the demo bar is taller than 89 px, one control row and two
instruction lines, or when the demo frame stops short of the viewport's
bottom. With touch emulation it reads the element under each point of the
site bar on a tablet (1024x768), and of the home header and Why's and Style's
contents on a phone (390x844). It fails when a control takes taps across less
than 44 x 44 px or when another control takes taps on its own box. At 320x568
it fails when a control in the Home, Why, Style or Architecture header reaches
past the viewport edge or takes another's taps. Above a demo, it fails when the
site bar's wordmark asks for any animation frame from 0.5 to 2.5 s after its
first frame with no input, or for none after a mouse move over the bar's
title. With touch emulation it also stacks Why's contents rows 8 px apart and
fails when a link takes taps on another's box. On Plume and Marble Hand at
1280x640, with every group of the shared tweak panel open, it presses Reset
and fails when Reset or Copy moves while the message shows or after it
clears. It holds the task that presses Reset for 750 ms, as a slow render
does, and fails when "Defaults restored." clears less than 1.5 s after the
first frame that shows it. Plume's message line is empty at rest; Marble Hand's shows a hint,
and the check narrows the panel to 200 px so that hint wraps. On
Plume it types into a textarea it adds outside the panel, then into a panel
number or hex field. It fails when Undo back in the textarea reverts the panel
field, or needs more than one press to undo the textarea's own typing. It fails when Undo or Redo in that panel
field changes the textarea, or when Undo in the field cannot undo its own
typing. It fails when Undo with a panel slider focused leaves the textarea's
typing, and when a panel field focused before another tab comes to the front
loses focus once the page is back. With another tab in front, it moves focus
from a number or hex field to the textarea, and fails when Undo there reverts
that field. It types each number as the field displays it: a field that
rewrites its text on blur still holds its Undo step, but the step then changes
no visible text. Each switch may take up to 30 s: the switch to 3D took 0.4 to 0.7 s on
m2 and 3.9 s on the hosted runner (2026-12-01). This gate is the regression
contract for the lab faults found in manual QA on 2026-08-18. It uses `&bare`,
which can omit scene HUD content; its Explode check proves camera movement,
not interaction with every omitted paint layer.

`LAB_PART=flight` runs only the Flight cases and `LAB_PART=rest` runs the
others; unset runs both. CI runs each part on its own runner, under its own
300 s deadline. `parts.mjs` assigns each case besides `page errors`, which
every run reports, to one part. The gate stops with an error at a case that is
in no part or in both, and fails a run whose part and fault select no case.
