# gpu-video-import-cadence

`STRICT_CAPABILITY=1 node instruments/gpu-video-import-cadence/run.mjs` measures
what `@petepetrash/munari/gpu`'s `kind: 'external-texture'` and `kind: 'video-copy'`
slots cost per frame in hardware Chrome (decisions.md #85). One `SurfaceCanvas`
draws `CARDS` (default 6) cards every frame, each sampling its own playing copy
of `apps/lab/src/scenes/genie/film.mp4` once or five times per pixel.

For a 3 s playing window and a 0.6 s paused window it reports, per `render()`:
`importExternalTexture` calls, `copyExternalImageToTexture` calls and their CPU
time, new external texture objects, group-1 bind groups, video frames presented (from
`requestVideoFrameCallback`), `render()` CPU time, GPU pass time (timestamp queries), and the CPU time of
imports that returned a new object against imports that returned the object
already bound. The page is cross-origin isolated, so `performance.now()`
resolves to 5 µs.

It asserts zero WebGPU validation errors and changing pixels while playing. For
external slots it asserts an import per card per render, no more group-1 bind
groups than new external textures while playing, and none while paused. For copy
slots it asserts no imports, no more copies than frames presented while playing
(plus one per card for the window's edge), no copies while paused, and no new
group-1 bind groups. A run with Vite removing the new-frame check, so the slot
copies on every draw, must fail the copy assertion. Each of `PAIRED_ROUNDS`
(default 9) paired rounds also runs the same page with Vite forcing the bind-group
rebuild on every draw, which is what the slot did before; the run fails unless
that fault breaks the bind-group assertion. The CPU saving is the median of the
paired differences, with a seeded percentile-bootstrap 95% interval. The rounds
share one browser, so they are not fully independent.

It also times a 1920×1080 pass that samples one paused video frame k times per
pixel (k = 1 and 5) through `texture_external` and through an `rgba8unorm` copy.
After 8 discarded warm-up rounds it runs 40 rounds, rotating which variant goes
first. It reports each variant's pass time, the median per-round ratio at each
k, and the cost of each extra tap, (k5 − k1) / 4. The external path includes the
YUV-to-RGB conversion that the copy did once at copy time. It then times the copy
itself from the GPU gap between two timestamped passes submitted around 0, 1 and
4 copies: the first copy's gap over none, which includes queue scheduling, and
the marginal cost of each further copy. That part is report only.

Parity draws one external card and one copy card at the clip's 600×396 with
nearest filtering, pauses at 1.2 s, and reads every pixel of both from the canvas
in the same task. It asserts that no channel differs by more than 1/255, and that
two faults (a copy into `display-p3`, a flipped copy) exceed it. With linear
filtering, at native size and at 240×135, the two paths filter in a different
order (YUV planes against 8-bit RGB); those differences are report only.

Two runs give each external card a cast shadow and bend it in its vertex
shader, so the silhouette shadow draws its mask through the manifest's
mask pipeline, which samples the same imported video frame in its own passes
before the card pass. The run asserts zero WebGPU validation errors and one
mask draw per card per render. A fault that withholds the video bind group
from the mask must bring the mask draws to zero.

A raw WebGPU page checks the two platform rules the slot relies on, on a paused
video. A bind group built in an earlier task must submit cleanly once its
external texture is imported again (asserted). An import submitted in a later
task without a new import is reported with its error; if it stops failing, the
run prints a note, because the slot could then skip imports.

Limits: one 600×396 H.264 clip on `HTMLVideoElement` (no `VideoFrame` source,
and every copy-slot video exposes `requestVideoFrameCallback`),
headless Chrome at 60 Hz, one machine. The
GPU pass time covers Munari's canvas pass, not the browser's decode or
compositing.
