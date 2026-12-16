# degraded

`npm run gate:degraded` is the CI gate for native HTML gestures with canvas
capture disabled. It passes `--disable-features=CanvasDrawElement` and checks
that Chrome honored the flag. In Flight, a press on a card's ✕ that slides off
before its release must delete nothing. `DEGRADED_FAULT=delete-at-press`
serves a delete at the press and passes only when that check fails and
nothing else does. A card carried to the bottom edge of a short window must
scroll the board at least 200 px in 1.2 s and take a later slot under the
still hand. `DEGRADED_FAULT=edge-scroll-off` serves no edge scroll, and
`DEGRADED_FAULT=edge-scroll-stale` serves a scroll that never re-aims the
card; each passes only when its own check fails.

CI also runs `DEGRADED_RENDERER=1 npm run gate:degraded`, and you can run it
with `STRICT_CAPABILITY=1` locally, to exercise a different fallback. Chrome can capture DOM, but the test refuses
WebGPU adapters and WebGL 2 contexts. It verifies real input completes two
planner day turns with task carry, Flight deletes, Genie minimize and restore,
and a keyboard change to a native Knobs slider. The Three scenes report the
induced startup refusal through their renderer error boundary. The probe logs
that report and fails on other console or page errors.

The same run opens Selection and Tear Planner with the lab's chrome and
requires the lab's notice to name `adapter-unavailable`, the refusal
`useSurfaceBrowserRefusal()` reports for the page (decisions.md #130).
`DEGRADED_FAULT=browser-refusal-unread` serves a hook that ignores every
Surface and passes only when that check fails on both scenes and nothing
else fails.

The same run delays Flight's renderer startup for three more checks.
A tap before startup must float a card that can be picked up after the
renderer starts. Pressing Escape before startup must leave the card on the
board and its note editable, whether Escape comes before or after pointer
release. The held-press case pauses the tap clock while the renderer starts
so the result does not depend on whether initialization fits in a tap.

A Surface without the trial keeps its DOM and reports the reason, so
nothing throws and nothing looks broken from outside. What breaks is a
gesture that arms a transition only a renderer can finish: the scene
enters a state no further input can leave, and it does so silently.
That shape shipped four times before anyone noticed — the knobs panel
carry and resize had no consumer, genie's minimize waited on a flight
that could not take off, flight's drag waited on the same thing, and
logo offered a 3D segment whose Canvas never advanced a frame
(2026-08-23). The other gates all launch capability-enabled, which is
also every machine anyone develops on, so this path was the one nothing
exercised.

Per scene: flight carries a card across columns and requires the board
to reorder **while the pointer is still down**, the card to stay under
the hand within 4px, and delete to remove exactly one card; genie
minimizes a window to the dock, restores it, and drags one by its
titlebar; knobs moves its panel by the carry handle and resizes it by
the grip, opens 338 px wide under the art on a 390 × 844 phone with every
dial and switch below the art, and opens in two columns (512 px) in a
1366 × 700 window; selection drags over the prose and requires real characters
selected; logo requires the word on the page and the renderer toggle
absent. Every scene must also finish with an empty console — a scene
that throws is a blank page, and that is how the Safari fault stayed
invisible.

Every clause here was falsified before it was kept: a plausible bug was
reintroduced and the gate had to report it. Two that could not fail were
removed rather than repaired. The logo scene animates continuously, so
"a control moved the word" passed whether the control was wired up or
not.
