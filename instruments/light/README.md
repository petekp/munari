# Light and Postcard demos

These probes load the framed demo documents directly: `?scene=light&framed`
and `?scene=postcard&framed`. Light holds the lit headline and its light
controls. Postcard holds the same lamp over the liftable form. They are local
checks; CI membership is unchanged.

`npm run probe:light-opening` builds the lab and records each framed page in
Chrome with an empty cache and a delayed entry script. Except in the
background-tab case, a framed page is visible while it prepares. When its lighting has drawn, or when it falls back to native
content, it sets `data-page-ready` on `.light-page` and on the document. After
that mark, the Light heading or the Postcard card must stay within one CSS
pixel. The resting shadows must stay within 0.01 normalized mean RGB error of
the last recorded frame. On Light the sampled region is the heading and the
shadows around it. On Postcard it is the action button's cast shadow on desktop
and the card's own shadow on a phone. Each page frame stamps its number into
the top-left corner, outside the scene and every sampled region. The pixel
check matches each recorded frame to the page frame that drew it by that
number, not by its compositor timestamp, which can fall after a later frame's
ready mark. The stamp also keeps Chrome recording static fallback pages.

An early-ready control marks the document ready at its first content. It must
fail both the readiness check and the pixel check. On Postcard the control also
delays the real shadow worker by one second. Light has no worker, so its
control delays the fonts its lighting waits for by one second. Delayed fonts on a phone, no HTML
capture, and no GPU renderer with failed fonts exercise Light's fallbacks. A stalled
shadow worker must bring Postcard to native content within the four-second
deadline. Light loaded behind a second tab for six seconds must still light
once shown, because the deadline counts only visible time. Its control checks
that the page stayed hidden past the deadline. Light's animated entrance is
recorded without the pixel check.
Neither page may request another demo's code. This checks recorded compositor
frames, not a network-independent speed budget. Use `HEADED=1` for visible
Chrome, `STARTUP_OUTPUT` for artifacts, and `STARTUP_CASES` for a
comma-separated subset. See [decision #57](../../docs/decisions/lab.md#57).

`npm run probe:room-opening` opens each framed room scene (Workspace, Glass,
Explode) on a first visit at 100 KB/s with 300 ms latency. The room's 1.5 MB
environment map cannot land in time, so the reveal must come at the late
notice: 4.0-4.25 s after the stage's code has arrived. The case fails if the
map landed first, if the throttle did not slow the scene's code, or if the page
fetched another room scene's code. No reveal may come while a face is still
loading, and the explode-late-fonts case delays every font past the late
notice so the reveal must wait for them. `ROOM_BASELINE` adds another checkout's
`apps/lab` as an alternating second arm, recorded without the checks.
`ROOM_CASES` and `ROOM_BLOCKS` pick the cases and the number of blocks.

`node instruments/light-opening/profile.mjs` times how the framed production
Light page reaches readiness, without network delays or a screencast. It runs
one fresh Chrome session by default. Timings cover the entry script, fonts,
headline mask, each renderer's `init()`, backdrop capture and composition readiness.
Light has no raised elements, so it makes no shadow-worker request.
`PROFILE_BASELINE` adds an alternating comparison against a directory holding a
saved `light/` scene folder and `index.html`; the rest of the application stays
current. `PROFILE_OUTPUT` chooses the local build and result directory.
`PROFILE_PAIRS=2` or `3` repeats the comparison. A stalled protocol call, including
closing the browser, fails after 15 seconds. The profiler refuses another build or
launch when the one-minute host load reaches 75% of the logical CPU count. Run
it alone, keep GPU checks serial, and do not treat overloaded-host timings as
evidence. This is a local diagnostic, not a speed budget or a visual gate.

`node instruments/light-opening/mask-fidelity.mjs` compares every shadow-mask
byte with the original dense transform at desktop and phone widths. Postcard
supplies the real relief geometry from its raised buttons. Fixed plans cover
fractional overlapping boxes, clipped edges, empty kinds and saturated gaps,
with both DOM Canvas2D and OffscreenCanvas. Light checks that an unchanged
headline reuses its mask and that a same-width text change replaces it.
`MASK_OUTPUT` chooses the evidence directory. The frozen `maskReference.mjs` is
an independent test oracle. In the readiness and mask checks, a stalled protocol
call fails after 30 seconds, and each browser closes afterward. See [decision #57](../../docs/decisions/lab.md#57)
for the exactness requirements.

`npm run probe:light-headline` checks Light's headline: monospace HTML,
extruded 3D geometry, shader colour, pointer response and native selection.
Its black shader control compares glyph contrast with the same native text; the
0.95–1.05 contrast range matches the other sharpness checks. A half-density
render must lose contrast. It also checks that the light controls fit on the
first screen on desktop and on a phone, reduced motion, 3x parent zoom,
no-capture rendering and the native fallback without a GPU renderer. Use `HEADED=1` for
visible Chrome and `HEADLINE_OUTPUT` for its evidence directory. Decision
[#56](../../docs/decisions/lab.md#56) records scope and limits.

`npm run probe:heading-edges` checks the shadow-mask fringe around Light's
native heading in a 3x zoomed iframe. It compares the current receiver
clearance with a zero-clearance control, keeping the cast-shadow field
unchanged. A page-only receiver provides the reference around the ink. Normal
and selected lettering must each reproduce the defect in the control, remove at
least 99% of conspicuous fringe pixels, and preserve the opaque ink core. The
selected case positions the light over the letter so its shadow overlaps that
footprint. `HEADED=1` uses native display density; `TEST_DPR` can reproduce
another density, and `LIGHT_PROOF_OUTPUT` chooses the artifact directory.
Decision [#50](../../docs/decisions/lab.md#50) states the clearance.

`npm run probe:light` first renders the lighting shader against known geometry.
It checks separated shadows from thin silhouettes, one visibility result for
coincident casters, raised receivers, and a finite-source penumbra. Raised
selected heading ink must cast a longer shadow onto the page. The same edge is
measured at 6px and 22px above the receiver: its 10–90% softness must grow by
more than twofold, without intensity reversals or large pixel jumps. A
point-light control must keep the higher edge sharp. These profiles read the
shader's visibility before tint and exposure. At the default heights, another
pair moves the bulb across the page. The rounded bulb must broaden the distant
edge beyond a control whose emitter is parallel to the page. Decision
[#50](../../docs/decisions/lab.md#50) records the model.

On Light, the same run selects "Unified." with the shortcut and checks that
only that line is raised. It double-clicks native heading text, drags the light
without losing the selection, moves the light with the keyboard, and changes
its distance. The shadow band must add no scroll range past the content. A
selection that starts above the heading must raise only the line it reaches
inside it, and selecting the whole heading must raise all three lines. A
selection made six seconds after the last input must still finish rising.
A window blur mid-drag must end the drag and restore text selection
(`interaction.mjs`). Light must fit 390 and 320px widths without horizontal
overflow, and scrolling must move the headline canvas without resizing it. In
the overview's stage, scaled by a CSS transform at 390px, the Light and
Postcard lamps must cover the frame's whole width and the headline canvas the
whole shaded word (`staging.mjs`).
On Postcard, hovering the button must not add a CSS shadow over the shader. The
run lifts the card, clicks its field through the bent paper, types, and
returns it. The same input element must hold the typed value. At 390 and 320px
the lighting must match the new page width, and a lift and return must keep
that input. Separate Chrome profiles check lighting without HTML capture and
native content with WebGPU and WebGL disabled; without a GPU renderer the
postcard button keeps its CSS shadow. HTML-in-canvas is required for the main run. `HEADED=1` preserves
native display density; `LIGHT_PROOF_OUTPUT` chooses an output directory and
`CHROME_PATH` selects Chrome. Evidence stays outside the repo.

GPU time is the sum of the lighting redraw's render passes, including the paper's
shadow map and native-density receiver draw: WebGPU timestamp queries, or WebGL 2
timer queries on the fallback. Idle time between passes, CPU work and the separate
bulb and card renderers are excluded. Frame intervals
describe this machine, not a portable performance gate. The run then holds the
page's clock still, as the handoff gate does, while the drift loop keeps running.
Over the next 150 frames the lighting must not redraw at all: Chrome over Metal does not repeat its multisampled pass bit for bit
([platform.md #49](../../docs/platform/chrome-faults.md#item-49)), so a redraw of
unchanged values can change the page. Native silhouettes use
64 deterministic rays toward a spherical light source. Curved paper uses
filtered depth maps; this is not a path-tracer comparison. Postcard handoff
timing and scrolling remain `probe:postcard`'s contract.

`npm run probe:light-lamp` checks the lamp on Light. It moves the glass over
heading ink and compares its pixels with emission disabled, an index of
refraction of one, and a changed native heading color. These controls separate
the filament, refraction, and live page capture. It checks that the cord bends
while keeping both ends attached, and captures 390 and 320px widths. On
Postcard it checks that the lamp's page copy claims no second live postcard,
then moves the lamp over the lifted card. A no-capture Chrome profile keeps
glass reflections and emission but cannot refract page content.

The probe reports frame intervals and, on the WebGL 2 fallback, lamp GPU time;
these describe the current machine. WebGPU timestamps miss the canvas copies
before the lamp's passes, so that backend reports GPU time as unmeasured. Lamp motion alone must not repeatedly repaint the captured page.
`HEADED=1` keeps native display density; use `STRICT_CAPABILITY=1` to require
the enhanced path. `LAMP_OUTPUT` selects an evidence directory outside Git.
The observer and optical controls are injected into the served copy only.
Decision [#52](../../docs/decisions/lab.md#52) records the optical and cord limits.

`npm run probe:lamp-quality` checks a 3x pinch-zoomed parent containing the
framed Light demo in an offset iframe. The lamp must use display density times
the parent zoom, crop its buffer to the visible area, and keep refraction
aligned with live heading content. With emission disabled, its edge error must
be below 65% of the stretched-bitmap control against a supersampled reference.
Separate pixel checks require light across the glass and outside its
silhouette. Both capture-enabled and no-flag Chrome run through the same zoom
test. `HEADED=1` retains native display density, and `LAMP_OUTPUT` chooses an
evidence directory outside Git. Decision [#52](../../docs/decisions/lab.md#52) states
the zoom rule.
