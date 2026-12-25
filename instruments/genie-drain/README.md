# Genie checks

## genie-film

Checks that one video decoder and one frame canvas stay current through
repeated Genie handoff changes. `npm run gate:genie-film`.

The required gate runs two minimize and restore cycles. It requires
stable decoder, canvas, and source identities; monotonic frame generations;
exact pixel and presentation receipt tuples; ordered native reveal before
renderer release; complete landings; and no black or uncovered sampled boundary region. It then loses the renderer's GPU device (the WebGL 2 context on the fallback backend) while the renderer has presentation authority
and requires immediate native state and receipt fallback. Native video loop
events are reported separately from handoff-induced media events.
The Genie route uses HTML capture for its window chrome, so this gate launches
Chrome with `CanvasDrawElement` enabled.

Each leg is recorded with `recordPageFrames`: the page draws its frame
number in a strip at the top left, and every page frame between the start of
the leg and four frames after it must appear in a recorded image. A recording
that skipped a page frame is refused and the leg is redone, up to three times.
Each image is paired with the in-page sample of the same page frame by
`document.timeline` time, so phase boundaries and the context-loss cut are
page frames, not screencast timestamps. These checks sample 45 interior points
and match the source picture within five page frames either side; they do not
establish the identity of every displayed video pixel.

`GENIE_FILM_FAULT=drop-frame` drops one page frame from the first minimize
recording, so every attempt is refused and the gate fails.
`GENIE_FILM_FAULT=hole-at-wall` hides the overlay for the first frame of a
minimize that has left the DOM, the blank boundary frame the gate exists to
catch; the gate fails on it.

`npm run gate:genie-film-context` is the focused stressed check.
It runs one cycle at 4x CPU throttle, then loses the renderer's GPU device and requires that,
after the first matching native frame, no later recorded image exceeds the
source-picture error limit. Missing source observations fail the measurement.

The throttle is 4x because Chrome's screencast sometimes stops sending images
for about 50 ms, so a recording misses a page frame that was on screen for
two or three frames. `recordPageFrames` refuses such a recording and records
again, up to three times. On the M2 on 2026-12-12, at 6x every recording of
the first minimize missed a frame (6 attempts in 2 runs), so the gate could
never pass. At 4x the gate passed 6 runs of 6, and the soak refused 7 of 57
recordings and passed after recording them again. The soak also refused
recordings at 3x and 2x, so no throttle from 2x to 6x records every flight
on the first attempt.

The 24-cycle, 4x CPU version is a deliberate soak, not a normal completion
gate: `npm run probe:genie-film-soak`. It keeps the original 240-second
watchdog and pixel thresholds.

## genie duplicate drag

Checks that a restored window does not leave its final scene image
behind when the live DOM window moves. `npm run gate:genie-duplicate`.

The gate restores the square window at Retina density and 6x CPU throttle,
then starts a real title-bar drag as soon as the DOM copy becomes observable.
The restore and drag are recorded with `recordPageFrames`, which refuses and
redoes a recording that skipped a page frame, up to three times. Every
recorded image is checked at the old and new rectangles. The gate requires
zero images with both copies, with the moved window still visible in the
final image. It then starts a new minimize in the reveal commit. The second
flight must get a fresh component lifetime and reach the dock instead of
inheriting the prior flight's landed state.

`GENIE_DUPLICATE_FAULT=drop-frame` drops one page frame from the recording,
so every attempt is refused and the gate fails.
`GENIE_DUPLICATE_FAULT=left-behind-copy` leaves a static copy of the restored
window at its resting rectangle when the restore lands, the image the defect
leaves; the gate fails on it. It is a page-level stand-in: no library change
tried so far makes the overlay keep its last image under this gate.

## genie shadow handoff

Checks that translucent window shadows keep the same opacity while
presentation moves between DOM and the scene renderer. `npm run gate:genie-shadow`
measures the fixed shadow strip in every page frame around both handoff
directions. It also checks that the shadow travels with the
sheet and fades only where the funnel has squeezed it past legibility.
It records on the platform recorder (`instruments/recordPageFrames.mjs`),
which on Linux uses BeginFrame control in chrome-headless-shell: set
`CHROME_HEADLESS_SHELL` to its executable. A recording that skips a page
frame is made again, up to three times, then the gate fails.
`GENIE_SHADOW_FAULT=drop-flight-frame` and `GENIE_SHADOW_FAULT=drop-reverse-frame`
each drop one page frame's images in that handoff only, to check that.

## genie pose flash

`npm run gate:genie-pose-flash` compares a stationary circle and square with
their native HTML reference through a real mouse handoff on both engines.
CSS pose and scene geometry are fixed to isolate capture correctness. Every
recorded scene image must match in both directions within a one-device-pixel
neighborhood: at most 2% may differ by more than 40 summed RGB levels.
Correct circle frames measure 1.13% and stale-pose controls 4.8% or more
(decision #2). The five
projected figure points must stay within 0.25 CSS pixels of the native rectangle.
The scrolled control minimizes in slow motion (Shift-click, 6x), scrolls the page
120 px under the fixed scene canvas after the first scene draw, and every later
draw must keep the figure within that limit of the native rectangle where the
scroll moved it, and the flight must be set to the slow-motion 3.72 s. At normal
speed a loaded renderer drew only 4 frames in the flight, so a scroll after the
second left 2 of the 3 draws the control needs.

The first actual scene draw must be recorded. Its framebuffer is held for 40 ms
to make it observable. When the recording skipped a page frame just before its
first scene image, that frame may have shown the first draw, so the case is
recorded again. When every page frame was recorded, a missing first draw fails.
Observation lasts at least 80 ms from the first recorded scene image and through
a later image naming a second distinct known draw marker. A suppressed color
write still counts as a draw marker for the later-blank control. If no second
marker is recorded, correct first-draw images alone remain unverified. Hosted
runners drew the scene every 88–106 ms, so 80 ms alone can hold a single draw.

The recording must show every page frame in that interval. A strip outside the
sampled region writes the page's animation-frame number into pixels, so each
recorded image names the page frame it shows. A second marker identifies
submitted draws, and a one-pixel animation keeps static frames observable. A
recording that skips a page frame fails as unverified. The time between
recorded images is not limited. A change the compositor makes between page
frames is judged only in the images that show it.
Each case allows at most three recording attempts. Observed pixel, geometry,
control and page errors are judged before missing evidence. The known first
80 ms still passes through the coverage law before a missing second marker can
trigger a retry. For the later-blank control, only the required later
suppressed-write observation is deferred when its second marker is absent.
Cleanup finishes before retry eligibility is decided. Only inadequate recording
evidence is retried, and every retry is reported.

An independently stored earlier dash pose and a blank texture must fail from
the first scene frame onward. A later suppressed color write must also fail
after a correct first frame. Every recorded image after the first presentation
is scored. These controls detect a consistently wrong image or a later loss,
which counting or filtering picture changes could miss. `POSE_MODES`, `POSE_WINDOWS`, and
`ROUNDS` select or repeat cases; `POSE_OUTPUT` chooses artifacts. The default
runs all sixteen cases once. This check does not measure natural motion, dynamic
freeze timing, or performance.

## genie restore flash

Checks that pressing a dock tile shows nothing at the window's desk position
until the sheet arrives there. `npm run gate:genie-restore-flash` runs three
restores per engine and reads a DevTools screencast, because the DOM cannot
see this fault: the slot keeps `data-away="true"` and its page copy keeps
`visibility: hidden` for every frame of the flash.

The sampled window must arrive later, and this unfocused fixture must not
activate a warm native ride. Focused preparation and selection are checked by
the API preparation fixtures.

A flash is a recorded image that shows the window at the desk and is followed
by one that does not. The arrival is where the last run of images showing the
window begins. The recording must show every page frame from the press to the
arrival, read from the same strip as the pose check. The check once called
anything shown within 150 ms of the press a flash. A hosted runner presents its
first frame after the press at about 150 ms, so a flash there was read as the
arrival.

The default recording uses quality-100 JPEG to reduce encoding overhead.
The shared scorer retains the reference and sends at most eight images per decode
message at the existing viewport. Every selected image after the final pre-press
reference is scored. Received, acknowledged, and decoded image counts, batch
sizes, encoded bytes, and collection-tail status appear in the gate output.
`RESTORE_CAPTURE_FORMAT=png` retains the PNG comparison path. A run still needs
three fully recorded restores per engine, within at most nine attempts. Each
incomplete recording is reported with the page frames it showed. Only
incomplete coverage is retried; an observed flash, missing arrival, native
ride, or page error fails immediately.
This is a bounded sample of verified trials, not a claim about discarded trials.

Each restore also checks that the sheet shows the window as it was when it was
minimized. Just before each minimize the gate paints a colored swatch in the
window's body, a different color from the one before. Every recorded sheet
image that covers 95% of the desk must hold at least half of the swatch pixels
that the page window holds once it takes over. The sheet is warped in flight,
so earlier images are not judged: the funnel's wide top reaches the desk first,
and the swatch has only about 1,000 pixels one image after arrival, against
9,100 or more from 96% coverage. The page window takes over at the first page
frame where `data-away` is no longer `true`, read from the recording's page
frame clock. A picture the page stopped updating shows no swatch, and the
check fails it. A sheet that is stale only until it covers 95% of the desk is
not seen. `sheetFreshness.mjs` holds the judgment and its unit test.

Each engine starts with a control. It shows a picture of the window at the
desk for one page frame at the press, then restores as usual. The ordinary
pixel scoring must count that frame as a flash within three recordings. A
recording that showed every page frame and missed the control fails the check.

## genie-film-reorder

Checks that Genie replaces its old film rectangle with the keyed anchor
from a newer outer DOM paint. `npm run gate:genie-film-reorder`. A
probe-only edit swaps the titlebar and film in the page's window, keeping
the sheet size, and calls `useSurfaceRefresh()`. The gate requires a
newer accepted paint and moved film UVs, then proves the native window
stays visible until the required film frame earns a qualifying
presentation receipt.
