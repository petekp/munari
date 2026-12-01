# lifting-pointer

CI gate: input and hover follow the displayed content during handoff
(decisions.md #33). `npm run gate:lifting-pointer`.

The current fixture keeps one live button and records the accepted presentation
at each click. It checks page and scene clicks, three offsets within a 700ms
preparation window, and native hover during preparation. The initial scene
request must also tolerate asynchronous renderer mounting.

Page/scene requests must agree with visible content and `Surface.Scene` lifetime.
After return and cleanup, the custom child's frame subscription must stop. A
static scene hold must let the demand renderer become idle while its presenter
remains mounted. Native-versus-relayed delivery is measured by the separate
native-pointer gate, not inferred from two supposed React instances.
