# hold-object-keys

Checks that a change to an object's own pipeline state reaches a
`SurfaceCanvas` draw without a blocking pipeline build, and that a held
`InstancedMesh` or `Sprite` draws its own per-object values once its look
is built (decisions.md #81). `npm run probe:hold-object-keys`.

The page loads one object per mode, waits for `<Loading>` to report the
canvas loaded, changes the object at armed frame 1, and records 40 armed
frames. Each frame records the blocking pipelines three asked the device for
while that frame drew, and the canvas pixels read back in the same task.

- `mirror` sets a lit box's `scale.x` to -1, which flips its winding.
  three keys the winding in the pipeline (`WebGPUBackend.getRenderCacheKey`).
  It fails on any blocking `createRenderPipeline` call after the change.
- `geometry` gives the box a geometry with a `color` attribute, under a
  material with `vertexColors`, and sets `material.needsUpdate`. That
  changes the node build and the shaders. It fails like `mirror`.
- `instanced` moves the one instance of an `InstancedMesh` from the left
  point to the right point and turns it from red to green. `sprite` moves
  a `Sprite` the same way through its `center`. Each fails unless every
  armed frame is blank at the left point and shows the new color at the
  right. A stand-in built from copies of the instance data or the center
  failed both: the object kept drawing as it was when its look was built.

`mirror` and `geometry` fail at 2026-12-02 HEAD, with one blocking build
each on the change frame. While the new look builds, the canvas draws the
object's last built look on the changed object, and that draw needs a
pipeline nobody built. On m2, cold, the `geometry` build held its frame
for 193 to 207 ms, and the `mirror` build cost nothing measurable.
Drawing nothing while the look builds passes both, and hid the box for 13
or 14 frames in `geometry` and 1 in `mirror`. The
choice is open.

Each load puts a random literal in the box's shaders, so every run compiles
them cold, as a first visit would, whatever ran before.

The runner prints, by armed frame, the blocking builds, the frame interval,
the time of the draw call, and the time the readback waited for the GPU.
The readback waits for the GPU process, so a blocking build's compile shows
there and the node build's main-thread work shows in the draw call.

`STRICT_CAPABILITY=1` fails a run without WebGPU; otherwise the run prints
`SKIP`, and nothing was measured. `HOLD_KEYS_MODES=mirror,sprite`
selects modes. `HOLD_KEYS_OUT=<dir>` writes armed frames 1 to 6 of each
mode as PNGs.

The probe counts only blocking calls made inside the armed draws. Times are
taken in headless Chrome. Armed frames 1 to 6 also encode a PNG, which the
next frame's interval includes. The page reads the canvas back on every
frame before arming, so the readback's first-use cost stays off the change
frame.
