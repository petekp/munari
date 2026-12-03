# When enhanced rendering is unavailable

A `Surface` keeps its HTML native while its renderer is unavailable or preparing.
Use `supportsCapture()` or `useCaptureSupport()` to check capture capability.
Use `onPresentationChange` to choose the action's native or scene path from the
current presentation. If the first gesture itself requests the scene, use
renderer readiness to decide whether to start it. The root Three.js
`SurfaceCanvas` reports renderer startup with `onCreated`. The `/gpu` canvas
reports it with `onReady`. Keep the action available on the page while the
renderer is unavailable or starting.

`<SurfaceCanvas>` skips software/fallback GPUs cleanly under its default
`softwareRendering="page"`, leaving every `Surface` in retained HTML without
loading effects or stalling frames (and tearing down any child capture sources).
On animated or `<video>` Surfaces, pass `liveFallback="page"` alongside `live`
(or `refresh="live"` on `/gpu`) so they stay on the native page when the capture
engine cannot follow live updates (`snapDOM`).

Scene-only visuals (`SceneSurface`) need their own fallback. Keep the content-root
sizing, paint, mask, and hover rules in
[authoring](https://github.com/petekp/munari/blob/v0.7.1/docs/authoring.md).
