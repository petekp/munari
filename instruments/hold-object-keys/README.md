# hold-object-keys

Checks that a change to an object's own pipeline state reaches a
`SurfaceCanvas` draw without a blocking pipeline build, and that a held
`InstancedMesh` draws its own instance matrices once its look is built
(decisions.md #81). `npm run probe:hold-object-keys`.

The page loads one object per mode, waits for `<Loading>` to report the
canvas loaded, changes the object at armed frame 1, and records 24 armed
frames. Each frame records the pipelines three asked the device for while
that frame drew, and the canvas pixels read back in the same task.

- `mirror` sets a lit box's `scale.x` to -1, which flips its winding.
  three keys the winding in the pipeline (`WebGPUBackend.getRenderCacheKey`).
  It fails on any blocking `createRenderPipeline` call after the change.
- `geometry` replaces the box's geometry with one that has no `uv`
  attribute, which changes the node build and the pipeline. It fails like
  `mirror`.
- `instanced` moves the one instance of an `InstancedMesh` from the left
  point to the right point. It fails unless the last frame is red at the
  right point and not at the left. A stand-in built from copies of the
  instance matrices failed it: the object kept drawing at the left point.

`mirror` and `geometry` fail at 2026-12-02 HEAD, with one blocking build
each on the change frame. The canvas keys the object after the change, and
draws its last built look on the changed object while the new look builds.
That draw needs a pipeline three has not built. Drawing nothing instead
passes both, and hides the object for two frames. The choice is open.

`STRICT_CAPABILITY=1` fails a run without WebGPU; otherwise the run prints
`SKIP`, and nothing was measured. `HOLD_KEYS_MODES=mirror,instanced`
selects modes. `HOLD_KEYS_OUT=<dir>` writes armed frames 1 to 6 of each
mode as PNGs.

The probe counts only blocking calls made inside the armed draws. It does
not time the GPU process, so it does not say what a blocking call cost.
Frame intervals are printed but taken in headless Chrome, and armed frames 1
to 6 include the PNG encode.
