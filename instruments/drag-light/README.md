# drag-light

Does a dragged slider keep up with its picture, and does a light fed from the
slider's boxes keep up with it? The page is the lab's `?scene=drag-light`: a
panel that stays in the scene, with a real `<input type="range">`, two buttons,
a label and a color input. A `/gpu` material lights the panel from the fill and
shades it behind the raised controls. The panel's own code measures the boxes
in `onFrame`; the library gives it nothing new.

This is a diagnostic, not a gate. `node instruments/drag-light/run.mjs` runs it.

## Plan, fixed before the first measured run (2026-12-30)

### Arms

| Arm | What moves | Drawn by |
|---|---|---|
| plain | the page's own slider, no Munari canvas | the browser |
| a | a real drag, light off | `/gpu`, plain capture |
| b | a real drag, light on | `/gpu`, the light material |
| c | the light only; the pointer is dragged below the panel and no capture runs | `/gpu`, the light material |
| three | a real drag, light off | three.js |
| b, held | arm b with the light's boxes held back one frame, the time HTML-in-canvas needs to show a change | `/gpu`, the light material |
| b, fault | arm b with the light's boxes held back three frames | `/gpu`, the light material |

Every arm but `plain` runs with HTML-in-canvas and with snapDOM. `b, held` was
added after the first short run and has no pass line.

A review of the first round changed the scoring, not the recording: the
interval over page loads, the result with merged moves, the machine load beside
each page load, and the count of page frames in the fault check.

### Unit, population and sampling

The unit is one input step: a pointer move that carried the thumb at least 2 CSS
px past the last step counted. Steps in one drag are not independent, so the
drag is the cluster.

The population is a drag by mouse across the whole slider and back, 0.8 s each
way with a smooth start and stop, sent about 120 times a second whatever the
page is doing.
The machine is the M2, in headless Chrome at 60 Hz and device scale 2.

Each arm and engine gets 24 drags: 4 page loads of 6. Loads of all arms are
interleaved, and the order reverses on every other round.

### Trail

Every image of the recording names its page frame through the clock strip. The
thumb's place is read from the thumb's pixels, and the light's from the glow on
bare panel above the slider. Both are turned into slider positions with still
pictures taken at known values before the drags.

An input's trail starts at the time Chrome stamped on the pointer event. It ends
at the start of the page frame whose image first shows the thumb, or the light,
at or past the input's place, within 1 CSS px. The trail is counted in screen
refreshes of 16.7 ms, rounded up after a tenth of a refresh is taken off for
inexact times: a page that shows an input in its next frame scores 1.

The picture reaches the screen at least one refresh after that page frame
starts. The trail leaves that time out, so a person sees more delay than the
table shows.

Chrome merges the pointer moves that wait for a frame into one event, with the
newest move's time and place. The moves it swallowed waited longer. The table
gives a second result with those moves put back at the places a steady hand
would have passed. A gap where the probe itself stopped sending is filled too,
so this second result is a worst case.

### Missing images

When page frames are missing between the last image short of the place and the
first one at it, the step is unverified. Its trail lies between the first
missing frame and the image. The table counts these steps, and the result is
computed twice, with every such step at its shortest and at its longest.

### Estimator and pass line

- Trail: the share of steps shown within two refreshes. It passes when the
  lower end of its 95% interval is at least 95% with every unverified step at
  its longest. It fails when the upper end is under 95% with every unverified
  step at its shortest. Anything else is undecided. The interval is a bootstrap
  over drags, 4,000 draws, or a t interval over the page loads' own shares when
  that is wider: late steps come in bursts, and one load can hold most of them.
  The 95th percentile is reported beside it.
- Light cost: the mean GPU time of all render passes in a drawn frame, arm b
  less arm a, paired by round. It passes when the upper end of its 95% interval
  is at most 3 ms.

### Timing

Recording costs GPU and main-thread time, so times come from separate drags
with no recorder. One set of page loads times the capture, the upload and the
main thread while the hand moves; another times the GPU.

Capture and upload are timed inside their JavaScript calls. With HTML-in-canvas
the call only records the drawing, and Chrome rasterizes it later in another
process, so its time there says nothing of the real cost. The GPU figure covers
render passes only and leaves that raster out too.

### Checks on the measurement

- `plain` must show at least 95% of steps at refresh 1.
- The fault must move at least 95% of the light's steps by exactly three page
  frames and leave the thumb's median alone.
- Arm c must run no capture during its drags.

## Result, 2026-12-30

Measured on the M2 while other jobs ran, in headless Chrome 159. The load
average was 2.5 to 12 for the trail and 1.7 to 5.6 for the GPU times. The
main-thread times come from the M5.

| What moves | HTML-in-canvas | snapDOM |
|---|---|---|
| Thumb, light off, within 2 refreshes | 100.0%, pass | 98.4% (94.9 to 100), undecided |
| Thumb, light on, within 2 refreshes | 100.0%, pass | 97.6% (93.2 to 100), undecided |
| Its light, within 2 refreshes | 100.0%, pass | 100.0% (99.8 to 100), pass |
| three.js thumb, within 2 refreshes | 99.9% (99.6 to 100), pass | 5.4% (2.5 to 8.7), fail |
| The light's GPU time a frame | 0.46 ms (0.34 to 0.58), pass | 0.51 ms (0.41 to 0.61), pass |
| Main thread a moving frame, light on | 3.7 ms | 9.7 ms |

The four rounds used a light with a shorter reach than the one in the code now.
One more page load per row with the current light gave 0.50 ms with
HTML-in-canvas and 0.48 ms with snapDOM.

The light shows one refresh before the thumb, because the page measures its
boxes in the frame that a capture has yet to reach. Held back one frame, the two
stand 0.1 px apart at the median instead of 5, and both still show within two
refreshes at the 95th percentile.

snapDOM's late steps come in bursts, and more of them when the M2 was busier. On
three.js, snapDOM waits 150 ms between captures
(`packages/core/src/paint/capturePacing.ts`), which allows about 6 a second.

This leaves out real phones, other browsers, slower Macs, 120 Hz screens, larger
panels, the time from a page frame to the screen, and the raster HTML-in-canvas
does after its call returns.
