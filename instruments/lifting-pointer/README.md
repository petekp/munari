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

The hold part's presenter takes no input (`pointerEvents="none"`). In the scene
phase a real click on its parked copy must reach the page instead. Only the
HTML-in-canvas run can check this, because the snapDOM engine parks outside the
viewport.

Page/scene requests must agree with visible content and `Surface.Scene` lifetime.
After return and cleanup, the custom child's frame subscription must stop. A
static scene hold must let the demand renderer become idle while its presenter
remains mounted. Native-versus-relayed delivery is measured by the separate
native-pointer gate, not inferred from two supposed React instances.
