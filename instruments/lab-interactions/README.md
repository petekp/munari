# lab-interactions

Checks the real public lab routes through a capability-enabled browser.
`npm run gate:lab-interactions` tabs into Workspace content, clicks its
captured checkbox, recovers camera control after a panel drag, and checks
Glass, Knobs, Optics, and Explode pointer paths. It then deletes two Flight
cards and checks their column counts, moves cards with the keyboard (including
a Move requested from a floating card, a second request that replaces the
first, and each way to cancel a deferred request), and follows the reduced
motion preference. Flight liftoff, landing and the crumple shadow belong to
`gate:gpu-flight-handoff`. It also samples every frame of Logo's two renderer
handoffs, from before the switch to 3D until the page has shown its letters for
30 frames after the switch back, and fails on a frame that shows neither the
page letters nor the canvas. On Genie, with touch emulation, it taps a
window's minimize lamp and drags up from its dock tile. The window must leave
the dock before the finger lifts and land back on the desk. At four phone
sizes (375x548, 360x640, 390x844 and 320x568) it steps through every catalog
demo with the bar's Next control and fails when the demo bar is taller than
89 px, one control row and two instruction lines, or when the demo frame
stops short of the viewport's bottom. Each switch may take up to 30 s: the switch to 3D
took 0.4 to 0.7 s on m2 and 3.9 s on the hosted runner (2026-12-01). This gate
is the regression contract for the lab
faults found in manual QA on 2026-08-18. It uses `&bare`, which can omit scene
HUD content; its Explode check proves camera movement, not interaction with
every omitted paint layer.
