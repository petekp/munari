# When enhanced rendering is unavailable

A `Surface` keeps its HTML native and preserves author intent. No scene-only
completion callback can finish a gesture that never entered the scene, so branch
inside actions with `supportsCapture()` / `useCaptureSupport()` and commit their
ordinary HTML outcome.

`<SurfaceCanvas>` skips software/fallback GPUs cleanly under its default
`softwareRendering="page"`, leaving every `Surface` in retained HTML without
loading effects or stalling frames (and tearing down any child capture sources).
On animated or `<video>` Surfaces, pass `liveFallback="page"` alongside `live`
(or `refresh="live"` on `/gpu`) so they stay on the native page when the capture
engine cannot follow live updates (`snapDOM`).

Scene-only visuals (`SceneSurface`) need their own fallback. Keep the content-root
sizing, paint, mask, and hover rules in
[authoring](https://github.com/petekp/munari/blob/v0.7.1/docs/authoring.md).
