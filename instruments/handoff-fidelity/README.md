# Handoff fidelity

Run `npm run gate:handoff-fidelity`. It fails when a handoff changes any
pixel the user sees. A handoff moves a Surface between the page and the scene.

The gate records every page frame with the platform recorder (BeginFrame on
Linux, the screencast elsewhere; `recorders.mjs`). A strip at the top left of
each frame names how many Surfaces the scene holds and how many hold changes
have happened (`holdMarker.ts`). For each hold change, the last page frame
before it is compared with the next 6 page frames. The comparison covers the
Surface's box plus the outlines and shadows the page paints. Any differing
pixel fails. A recording that misses a page frame in a window is refused
(`handoffPlan.ts`) and recorded again, up to 3 attempts in all
(`recordAttempts.ts`). A recording refused on every attempt fails, and its
row names the refusal and each attempt's reason. Any other recording error,
such as a handoff that never settles, fails without another attempt. The
report keeps each refused attempt's reason. The summary line counts the
recordings that did not record, the refused ones among them, and refused
attempts. It counts and judges handoffs only in recordings that recorded, so a
recording that fails adds to "not recorded" and never to the failing handoffs.
A second line names the browser version, the WebGPU adapter, and how many
recordings' capture canvases got CPU or GPU storage
([decision #74](../../docs/decisions/capture.md#74)). The report keeps the
same in `browser`, `adapter` and each row's `captureStorage`, read from the
contexts the canvases got (`runContext.mjs`).

## Software adapters

On a fallback WebGPU adapter, such as SwiftShader on a hosted Linux runner,
the gate judges only that every recording was made
([decision #112](../../docs/decisions/project.md#112)). It still
measures each handoff and prints a `recorded` line with its differing
pixels, but no pixel result fails the run, and it saves no frames. It does
not measure run-on, which would refuse a landing near the end of the moving
content's animation iteration.
A recording that does not record still fails: a page that never loads or
throws, a press that makes no hold change, a hold change that does not settle, or a
recording refused on every attempt. The last summary line says which verdict
the run gave, and `report.json` keeps it in `verdict`. A run with a
deliberate fault needs a hardware adapter. Each verdict keeps its own
baseline, so a software run never replaces pixel results.

CI records only the fixtures, on the hosted runner, in four shards
(`HANDOFF_FIDELITY_ONLY='^fixture/'`). It catches a fixture that stops
recording on either engine at either density. It never records the lab
scenes and never judges pixels. Run the whole gate on m2's Metal adapter
before landing a change to handoffs. Only that run judges every handoff at
0 px and records the lab scenes
([decision #112](../../docs/decisions/project.md#112)).

A press's hold changes and their quiet must come within 300 page frames
(`cases.mjs`). The budget counts frames because a software renderer's
frames averaged up to 1.6 s each on the hosted runner. The lab scenes get the checks' lamp deadline
(`lampDeadline.mjs`), since a software renderer misses the Light and
Postcard pages' 4 s deadline.

## Cases

The fixture page (`handoffFixture.tsx`, served by `fixturePlugin.mjs`) holds
a small form. It runs on the `/gpu` entry and the root entry, each on both
capture engines at device scale 1 and 2. Each layout hands the form to the
scene and back three times:

- with nothing focused or selected,
- with a keyboard focus ring on the email field,
- with text selected in the note,
- growing the form by half a pixel while the scene holds it, then landing.
  The line below the Surface joins the compared region, so a page slot that
  kept its old height shows as that line moving.

The layouts put the form at whole pixels, at a top of 0.25 px, at 0.5 px with
an 18.5 px note, with the canvas at 0.5 px, with a canvas 461.7 px tall,
with 12 px corners, with 6 px corners and a dark border on a Surface as wide
as the form (`rounded-dark`), with a gradient behind the note
(`note-gradient`, plain and selection), and with a shadow whose tail
stores alpha 1/255 (`shadowed`, plain).

The `element` entry hands the form to an exclusive `ElementSurface` on
`/gpu` ([decision #125](../../docs/decisions/element-hold.md#125)). The form
stays where it is, and the hold hides it while the scene draws its copy. It
runs every step at whole pixels, the plain and resize steps at a top of
0.25 px, and the plain step on `rounded-dark` and on `shadowed`, where the
form's own shadow draws outside its box. A copy draws no selection highlight,
so its selection step compares the scene with the page without one. The
motion and translated layouts do not apply: a copy holds motion still by
copying it once, and a transformed ancestor is refused.

Each exception below is one entry in `exceptionRules.ts`, tried in that order.
A pixel near the arc of a rounded edge inside the Surface may differ by one
level per channel (decisions.md #92). That covers the Surface's own corners
and those of its buttons, inputs, outlines and unblurred shadows. The gate
finds those pixels from the page's CSS (`holdMarker.ts`, `cornerRamp.ts`),
not from the frames, widened by Chrome's measured antialiasing reach.
`npm run probe:arc-reach` (`arcReach.mjs`) measures that reach. A delta of
two there fails, and so does a delta of one anywhere else. The report counts
the excepted pixels.

While a text field has focus, a pixel of content painted after it may also
differ by one level (decisions.md #93). Chrome moves that content into the
caret's overlap layer, which the copy does not have (platform.md #42). The
gate takes it from the page at each hold change (`pageInk.ts`): the
field's focus ring and the ink box of every element after the field in tree
order inside its nearest stacking context. A hold that blurs the field, as
an exclusive ElementSurface's does, keeps the boxes measured in the page
frame before it, since that frame still showed the caret's layer. The field's own interior keeps zero
tolerance. A delta of two there fails, and so does a delta of one anywhere
else. The report counts the excepted pixels.

On an image a case names in `scaled`, a pixel may differ by one level when
the image draws at a size other than its natural size (decisions.md #100).
Chrome resamples it once for the page and once for the capture, and the two
land a level apart on some pixels. The gate takes the image's content box
from the page at each page frame and hold change (`pageInk.ts`), only where `object-fit`
is `cover` or `fill` and the scale in device pixels is not 1. Only the
gallery names its photographs. A delta of two there fails, and so does a
delta of one anywhere else. The report counts the excepted pixels.

A pixel in the first or last selected device column of a selected line may
differ by up to four levels (decisions.md #98). The /gpu lifting copy and
Chrome's native selection both repaint those pixels and land a few levels
apart. The gate takes the columns from the document selection's Range boxes
at each hold change (`holdMarker.ts`, `selectionEdge.ts`), over the rows of
those boxes. A delta of five there fails. The report counts the excepted
pixels.

On content a case names in `transformed`, a pixel may differ by two levels
where the content or an ancestor rotates or scales (decisions.md #104). Chrome
rasterizes such content once for the page and once for the capture, and the
two land a few levels apart inside the content's box; two levels pass. The gate takes each named
element's bounding box from the page at each page frame and hold change, while the element
contains a Surface holder or sits in one (`pageInk.ts`). The logo names
its letters and the postcard its stamp. A delta of three there fails, and so does a delta of one
anywhere else. The report counts the excepted pixels.

A case's `allowed` list names the residual difference a decision accepts on
one step's handoffs, narrowed by engine, device scale and direction where the
decision names them (`allowance.ts`, decisions.md #106). A handoff it
names passes when no frame has more differing pixels than its count and no
pixel moves more levels than its bound. genie's snapDOM landing at DPR 2 may
differ at one pixel by 19 levels. The log line names the allowance it applied.

A case's `engines` list narrows the capture engines it records on.
`scene/logo-upright` records on html-in-canvas alone: its snapDOM copy draws
the first letter's antialiasing two ways from run to run, so a 0 px verdict
there does not hold on every run yet (decisions.md #115).

On content that a running animation translates at a constant speed, a pixel
may differ by as many levels as the clock's rounding can move an edge
(decisions.md #101). The library pauses and rewinds motion by
`document.timeline` readings, which Chrome coarsens to 0.1 ms, so the content
can land up to its speed times 0.1 ms off. The gate allows that offset in
device px times 255 levels, 6 at DPR 1 and 11 at DPR 2 for the fixture's bar.
It takes the content's ink box from the page at each page frame and hold
change (`movingInk.ts`), swept one 60 Hz frame of travel each way along the
motion. Content a lift takes out of its holder keeps the box from the last
page frame it was there, which the compared page frame shows.
Eased, rotating, scaling or percent-based motion gets no exception. A pose a
frame ahead or behind moves an edge by hundreds of levels and fails. The
report counts the excepted pixels.

The fixture's motion cases lift and land the bar twice. The landing frame
alone cannot show a landing that runs on from a later pose, so the three page
frames after each landing are judged too (`runOn.ts`, decisions.md #66). The
gate reads how far the bar moved between each two consecutive frames from
their pixels, and compares it with the bar's velocity times the time between
the two page frames, which the page clock records. It fails a difference of
more than half that travel, so a bar that holds the landing pose or skips a
frame fails. Each lift and landing is timed by the page's last crossing to end
while the bar is in the first half of its slide. A landing whose judged frames
would still include the bar's jump back to its start is recorded again. The
second lift shows whether a landing left the capture copy at an old pose.
Each lift is judged where the hold stopped the bar: searching back up to 30
page frames from the last frame before the hold changed, the newest pair of
frames in which the bar moved more than half a frame of travel must show it
moving one frame of travel forward. A bar that stepped back as it stopped
fails, though every frame from the stop to the scene shows the same pose. A
page frame missing between that pair and the lift refuses the recording. The
judgement does not say when the bar stopped, and a step back of less than half
a frame of travel reads as standing still.

A step that selects text compares the highlight too. It fails when the page
shows no selection before the lift. An `ElementSurface` copy draws no highlight
(decisions.md #91), so the `element` entry's selection step excepts it. On the
highlight's pixels, a lift may show the page without the selection, and a
landing must show the page with it. Text that moves in the copy still fails,
and so does a landed page that lost its selection. The report counts the
excepted pixels.

The lab scenes in `cases.mjs` are driven through the control a user presses.
A scene whose own motion starts at the handoff is judged on its first frame
only. Content that moves on its own, with no handoff, makes no two page frames
equal, so genie is recorded with `probe=still`, which stills its figures and
the minimize pulse and keeps its minimize flight. The home page's seam hands
off when a slider crosses a threshold; its case presses the slider's arrow key
until the hold changes, which reaches the same handoff a drag does. Scenes that
hand off only when the page loads, and scenes that hand off only during a
pointer drag, are not covered.

## Settings

- `STRICT_CAPABILITY=1` fails a native case when html-in-canvas is
  unavailable. Without it, a native case still runs, on the engine the lab
  falls back to.
- `HANDOFF_FIDELITY_ONLY=<regular expression>` runs the cases whose name
  matches, such as `'^fixture/root/whole native dpr1'`.
- `HANDOFF_FIDELITY_SHARD=<k>/<n>` runs every nth recording, starting at the
  kth, so n parallel jobs run each recording once.
- `HANDOFF_FIDELITY_CPU_THROTTLE=<rate>` slows the page's main thread by that
  factor (CDP `Emulation.setCPUThrottlingRate`), on the macOS screencast
  recorder only. Work that lands a frame late on a loaded machine lands late
  every time: at 6, a ride left standing for a store it no longer matched
  failed 10 of 16 root `offset-half` lifts at scale 2 (2026-12-06).
- `HANDOFF_FIDELITY_OUT=<folder>` sets where `report.json` and the frames go.
  Each failing handoff saves one image: the reference frame, the worst
  frame, and the differing pixels in red.
- `HANDOFF_FIDELITY_FAULT=<fault>` serves a deliberate fault through
  `sourcePatches.mjs`. The run passes only when, in every recording on an
  engine the fault reaches, each step and direction the fault names has a
  failing handoff. The faults are `focus-twin` (no `[data-focus-visible]`
  twin; the /gpu lifting copy under snapDOM), `half-pixel` (the scene copy drawn half a pixel low; both
  engines), `selection-hold` (the selection dropped at the handoff;
  html-in-canvas, page to scene), `selection-landing` (the selection kept
  through the lift and dropped when the content moves back to the page;
  html-in-canvas, scene to page), `selection-clear` (a snapDOM capture
  clears the selection; snapDOM, both directions), `selection-undrawn` (a
  snapDOM capture omits the selection), `corner-shade` (the
  scene's partly covered pixels two levels off) and `interior-shade` (the scene's
  fully covered pixels one level off). A shade moves each channel toward the
  middle of its range, so a black or white edge changes too. `half-pixel` and the two shades
  reach compiled materials too, and must fail every step a recording runs,
  so they judge a scene case's own steps. Run the last two on the `rounded`
  and `rounded-dark` layouts, or on a scene with rounded corners. `caret-shade` (the scene's fully covered pixels two levels off)
  must fail the focus step on content painted after the field, on the
  element entry too. `image-shade`
  (the same two levels) must fail the gallery's crossings on its scaled
  photographs. `transformed-shade` (three levels) must fail the logo's handoffs on
  its letters and the postcard's lift on its stamp; while the logo's DPR 2 lifts fail clean, the run cannot
  report it caught, so read report.json. `discard-floor` (the shared alpha
  discard floor raised to 0.004, both entries) must fail every handoff of gpu-studio's
  flight card and the plain handoffs of the `shadowed` layout; run it with
  `HANDOFF_FIDELITY_ONLY='^(fixture/(gpu|root)/shadowed|scene/gpu-studio) '`. `logo-dodge` (the logo's pointer dodge chasing a lean the
  crossing already scaled, so the letters land leaning) must fail each logo
  landing on its letters. `logo-boot-lean` (the letters boot leaning and never
  land upright) and `logo-edge-alpha` (the letter material drops edge pixels
  whose alpha stores as 1/255) must fail every `scene/logo-upright` handoff;
  run them with `HANDOFF_FIDELITY_ONLY='^scene/logo-upright '`. `motion-frame` (moving content landing one 60 Hz frame behind:
  `live` content rewound a frame too far, held content resumed a frame
  back; both engines, scene to page) must fail the `motion` and
  `motion-live` landings on the moving bar. `motion-upload` (a /gpu landing
  dated by an upload the scene never drew; html-in-canvas, scene to page)
  must fail the /gpu `motion-live` landing. `motion-landing-pause` (rewound content
  paused through the landing frame and played on the next; html-in-canvas,
  scene to page) must fail each `motion-live` landing's run-on; on root it
  also fails the second lift on the moving bar. `motion-lift-behind` (each
  hold's pause completed at once, a 60 Hz frame before the timeline's time, so
  the bar stops one or two frames behind the page; both engines, page to scene)
  must fail each motion lift's stop. The shades enter where a root-binding
  material lands its
  color (`encodedOutput`), so they reach the gallery's own material. The
  postcard's material lands through Three's own output, so they are patched
  into it too.
  `selection-edge`
  (the /gpu lifting copy's selection line boxes one device pixel right;
  html-in-canvas, page to scene) must fail the selection lift beside the
  edge exception. While no rounded recording passes clean on every step, the run
  cannot report them caught; read report.json instead, where each handoff
  that passed clean must fail under the fault.
  `element-hold-early` (the element hidden while the Surface lifts, before
  the scene draws; both engines, page to scene) and `element-release-late`
  (the element shown two frames after the landing; both engines, scene to
  page) must fail every `element` step. `element-pad` (the copy's chrome
  measured from the Surface's own empty content instead of the element, so
  its shadow is cut at the box; both engines, both directions) must fail the
  `shadowed` handoffs; run it with `HANDOFF_FIDELITY_ONLY='^fixture/element/shadowed '`.
  `element-layer-phase` (the copy laid out at the element's layout phase,
  ignoring the rounding its `will-change` layer gets; html-in-canvas, both
  directions) must fail the plain handoffs of `offset-quarter` at DPR 2 and
  `offset-three-quarter`; run it with `HANDOFF_FIDELITY_ONLY='^fixture/element/offset-(quarter .* dpr2|three-quarter )'`.
- `HANDOFF_FIDELITY_CLEAN=<report.json>` is required with a fault: the report
  of a run of the same cases without it, or the directory that holds it. A fault run fails when a handoff it
  names did not pass in that report, because a handoff that already fails
  proves nothing about the fault. Narrow `HANDOFF_FIDELITY_ONLY` to cases
  that pass clean.
- `HANDOFF_FIDELITY_PREVIOUS=<report.json>` sets the earlier report that the
  regression list compares with: a report.json, the directory that holds it,
  or an empty file such as `/dev/null` to compare with none. The run reads it
  before recording, so it may name the report this run replaces. Without it, a run compares with this
  checkout's baseline, kept in the system temp folder. The run prints every
  handoff that passed there and fails now or is missing, and fails if there
  is one, so a regression in a row the change did not target still shows. Each run
  without a fault updates the baseline, except that a regressed handoff
  keeps its passing entry, so the next run lists it again. A recording
  the earlier report lacks is named and not compared. Delete the baseline
  file to start over. Fault runs neither read nor update it
  (`regressionReport.mjs`, `regressions.ts`). Each report records its
  format (`REPORT_FORMAT` in `report.ts`, now 4). A baseline of another
  format, such as a format 3 report from before the exception rules became one
  table, is discarded and started again from this run, and a report named in
  `HANDOFF_FIDELITY_PREVIOUS` or `HANDOFF_FIDELITY_CLEAN` in another format
  is refused.

## Limits

The clock freeze stops animation-frame timestamps from each press and
`performance.now` from the first reading in the animation-frame callback that
changed the hold, until the window after the change.
CSS animations, video and the compositor keep running, so a page element
that animates by itself shows as a difference. The gate checks pixels only.
It does not check that focus, selection or input stay with the element.
