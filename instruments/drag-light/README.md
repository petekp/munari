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

### Unit, population and sampling

The unit is one input step: a pointer move that carried the thumb at least 2 CSS
px past the last step counted. Steps in one drag are not independent, so the
drag is the cluster.

The population is a drag by mouse across the whole slider and back, 0.8 s each
way with a smooth start and stop, sent at 125 Hz whatever the page is doing.
The machine is the M2, in headless Chrome at 60 Hz and device scale 2.

Each arm and engine gets 24 drags: 4 page loads of 6. Loads of all arms are
interleaved, and the order reverses on every other round.

### Trail

Every image of the recording names its page frame through the clock strip. The
thumb's place is read from the thumb's pixels, and the light's from the glow on
bare panel above the slider. Both are turned into slider positions with still
pictures taken at known values before the drags.

An input's trail starts at the time Chrome stamped on the pointer event, so time
it spent waiting for a busy page counts. It ends at the page frame of the first
image that shows the thumb, or the light, at or past the input's place, within 1
CSS px. The trail is counted in screen refreshes of 16.7 ms, rounded up: a page
that shows an input in its next frame scores 1. One more refresh of scan-out is
the same for every page and is left out.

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
  over drags, 4,000 draws. The 95th percentile is reported beside it.
- Light cost: the mean GPU time of all render passes in a drawn frame, arm b
  less arm a, paired by round. It passes when the upper end of its 95% interval
  is at most 3 ms.

### Timing

Recording costs GPU and main-thread time, so times come from separate drags
with no recorder. One set of page loads times the capture, the upload and the
main thread while the hand moves; another times the GPU.

### Checks on the measurement

- `plain` must show at least 95% of steps at refresh 1.
- The fault must move the light's trail by three refreshes and leave the
  thumb's alone.
- Arm c must run no capture during its drags.
