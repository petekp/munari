# lifting-pointer

CI gate: input and hover follow the displayed content during handoff
(decisions.md #33). `npm run gate:lifting-pointer`.

The current fixture keeps one live button and records the accepted presentation
at each click. It checks page and scene clicks, three offsets within a 700ms
preparation window, and native hover during preparation. The initial scene
request must also tolerate asynchronous renderer mounting.

A press held across the lift's move of the live content must still click
the page copy. While the page still shows, a lift moves focused content into its
capture root once the scene's part adopts that root. The press starts before the
lift and holds until 150 ms after the capture root joins the document, so the
move is due while it is down. The move must wait for the release
(`surfaceContentPress.ts`). `npm run gate:fault -- lifting-pointer
press-moves-content` serves `Surface.HTML` without that wait, and this case must
fail. The rest and scene clicks are its controls.

A press held across a landing must click once, on each binding. `landing.html`
puts one Surface in the scene and asks for the page as the press goes down. The
press is held at least three times as long as an unpressed landing took, so the
landing is due while it is down (`landingPress.mjs`). The page must not show
before the release, and the landing must finish after it. `npm run gate:fault --
lifting-pointer press-ignores-landing` serves both bindings without that wait,
and both cases must fail.
The steady clicks below are not judged under that fault. It lets a landing fall
inside any press, so it may lose one of them too.

Steady clicks must not keep a landing waiting. The same page is asked back while
the button is clicked without a pause, with the page's zero-delay timers run 1 s
late. Chrome runs input ahead of timers, so clicks 1 ms apart delay them on a
fast Mac; the delay gives a slow runner the same condition. The Surface must land
within 5 s and every click must count once. `npm run gate:fault --
lifting-pointer press-outlasts-click` ends a press on a timer after its release
instead of on its click, and both cases must fail.

A click sent right after a landing must reach the page. The page runs its
animation frames by hand, so the runner can press after the frame that lands the
Surface and before the next one, with the mouse at rest on the button. Both
bindings run it with `pointerRoute="relay"`, because the canvas takes the mouse
only then. The click must count once. `npm run gate:fault -- lifting-pointer
canvas-outlives-landing` leaves the three.js canvas taking the mouse until its
next check, and that case must fail.

That case moves the mouse 1 px once the canvas takes it, so Chrome sends the
canvas its `pointerover` before the page's frames stop. A resting mouse may get
no `pointerover` until the page changes, and the landing is such a change. The
three.js canvas checks what is under the mouse on that event. When the event came
after the landing, that check cleared the canvas, and the click could count under
the fault too. It did in 8 of 1,103 faulted clicks on the hosted runner
(2026-12-21), and on one of 34 pages whose event came only after the landing
(2026-12-22). The case then checks that the canvas got the event. If it did not
within 5 s, the case fails with a message that starts `apparatus:`, which does
not count as catching the fault.

The hold part's presenter takes no input (`pointerEvents="none"`). In the scene
phase a real click on its parked copy must reach the page instead. Only the
HTML-in-canvas run can check this, because the snapDOM engine parks outside the
viewport.

Page/scene requests must agree with visible content and `Surface.Scene` lifetime.
After return and cleanup, the custom child's frame subscription must stop. A
static scene hold must let the demand renderer become idle while its presenter
remains mounted. Native-versus-relayed delivery is measured by the separate
native-pointer gate, not inferred from two supposed React instances.
