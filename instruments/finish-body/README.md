# finish-body

`npm run probe:finish-body` records the finish-demo bench while its settings
card moves between the page and the scene, on the native engine and on
snapDOM. It checks that no frame shows the page behind the card
([decisions.md #79](../../docs/decisions/renderer.md)).

The cases:

- the page takes over
- a lift
- a lift with a field focused on the page
- a body color change in the scene
- renderer loss after a return

Every recorded image must show the card's body in a band of its top padding.
An image where more than half the band matches the page ground fails. Each
engine must first catch a one-frame ground patch over the band. A recording
is judged over the page frames from one read before the action to one read
after it settles. It must show each of them, so an empty recording, or one
missing its start or end, is retried up to three times and then fails.

Each case also checks that its action happened: the lift with a focused field
ends with the card in the scene, the body color change shows the old color
first and the new one last, and the renderer loss loses at least one device,
requests a new one and ends with the card in the scene.

`FINISH_BODY_FAULT` names a deliberate fault, each of which must fail the
probe: `empty-recording`, `missing-first` and `missing-last` drop recorded
images; `no-lift` skips the focused case's lift; `no-body-change` sets the
same body color; `no-device-loss` loses no device; `loss-unannounced` destroys
each device without reporting the loss, so no renderer recovers.
`faults.mjs` declares them. CI runs `npm run gate:fault -- finish-body
missing-last` on the `auto` engine (`FINISH_BODY_ENGINES=auto`), where it must
fail every case but the control on the recorder's refusal of a recording
missing its last page frames.

On Linux the probe records with BeginFrame control, which only
chrome-headless-shell offers: set `CHROME_HEADLESS_SHELL` to its executable.
Each BeginFrame draws one page frame and returns its image, so no page frame
goes unrecorded. Chrome refuses BeginFrame control on macOS, where the probe
records the screencast.

A last page clicks a button, a segment and a play control through the scene,
types into a field, and checks each result in the DOM.

The band covers one edge of one card, so text and other cards are not judged.
`FINISH_BODY_ENGINES=auto` or `snapdom` runs one engine. CI runs this probe
in the `gpu-gates` job.
