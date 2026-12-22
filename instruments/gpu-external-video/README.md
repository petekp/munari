# gpu-external-video

`STRICT_CAPABILITY=1 node instruments/gpu-external-video/run.mjs` verifies
`@petepetrash/munari/gpu`'s `kind: 'external-texture'` video binding (decisions.md #85) in
hardware Chrome against real decoded frames (`apps/lab/src/scenes/genie/film.mp4`).
It measures first-frame import latency and GPU canvas pass time, checks playing
frame updates with zero app-managed `HTMLVideoElement` copies, full-frame and
cropped orientation/color parity against `copyExternalImageToTexture` (with a
deliberate Y-flip fault control), unready and `null` video fallbacks (both
explicit `options.fallback` and omitted `2x2` `VideoFrame` blending held at
`videoOpacity: 1` to verify `alpha === 0`), video source switches, `src` clear
poster + reload parity, readiness across a playing loop wrap and seek, an
ordinary 2D slot at the same `@group(1)` binding index, and a separately
scheduled caller reflection pass via `importExternalVideoTexture`, all with zero
WebGPU validation errors. Local verification probe; CI membership is unchanged.
