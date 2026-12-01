# lab-interactions

Checks the real public lab routes through a capability-enabled browser.
`npm run gate:lab-interactions` tabs into Workspace content, clicks its
captured checkbox, recovers camera control after a panel drag, and checks
Glass, Knobs, Optics, and Explode pointer paths. It then deletes two Flight
cards and checks their column counts, moves cards with the keyboard (including
a Move requested from a floating card, a second request that replaces the
first, and each way to cancel a deferred request), and follows the reduced
motion preference. Flight liftoff, landing and the crumple shadow belong to
`gate:gpu-flight-handoff`. It also samples Logo's two
renderer handoffs for blank frames. This gate is the
regression contract for the lab
faults found in manual QA on 2026-08-18. It uses `&bare`, which can omit scene
HUD content; its Explode check proves camera movement, not interaction with
every omitted paint layer.
