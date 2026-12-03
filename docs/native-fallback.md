# When enhanced rendering is unavailable

A `Surface` keeps its HTML native while its renderer is unavailable or preparing.
Use `supportsCapture()` or `useCaptureSupport()` to check capture capability.
Use `onPresentationChange` to choose the action's native or scene path from the
current presentation. If the first gesture itself requests the scene, use
renderer readiness to decide whether to start it. The root Three.js
`SurfaceCanvas` reports renderer startup with `onCreated`. The `/gpu` canvas
reports it with `onReady`. Keep the action available on the page while the
renderer is unavailable or starting.

Pass `onStatusChange` to a `/gpu` `Surface` to observe its requested and actual
presentation. It reports an initial status and then reports status changes,
even while the same presentation holds the content. A deliberate page request
or an accepted scene presentation has `reason: null`. A surface with
`exclusive={false}` reports `presentation: 'none'` until the scene draws it.

Use `status.reason.code` in code. Import `formatSurfaceStatusReason(code)`
from `/gpu` when you want to display the explanation. Status updates are
available while the renderer loads or fails. Adding a previously absent
callback reports the current status. Replacing an enabled callback reports the
next change. `onPresentationChange` still reports each presentation change.

```tsx
import { Surface, formatSurfaceStatusReason } from '@petepetrash/munari/gpu'

<Surface inScene onStatusChange={({ reason }) => {
  if (reason) console.info(formatSurfaceStatusReason(reason.code))
}}>
  <button>Continue</button>
</Surface>
```

| Status code | What the Surface is doing |
| --- | --- |
| `canvas-missing` | Waiting for a mounted `SurfaceCanvas` for the canvas ID or inherited host. |
| `preparing` | Waiting for the renderer, capture, or first accepted scene frame. |
| `offscreen` | Outside the canvas capture area. |
| `capture-unavailable` | Staying native because the installed capture engine cannot run here. |
| `adapter-unavailable` | Staying native because WebGPU could not provide an adapter. |
| `software-rendering` | Staying native because `softwareRendering="page"` skips the software adapter. |
| `renderer-unavailable` | Staying native because the WebGPU renderer could not start or recover. |
| `material-unavailable` | Staying native because the current material rejected preparation. |
| `live-fallback` | Keeping live content native as requested when the capture engine cannot follow updates. |
| `form-explicit-association` | Keeping a control with an explicit `form` attribute native. |
| `form-owner-outside` | Keeping a control native because its form is outside the Surface. |
| `form-unowned-radio` | Keeping a named radio group without a containing form native. |
| `unsupported-content` | Keeping embedded documents, audio, or custom or shadow DOM native. |
| `video-capture-engine` | Video handoff requires HTML-in-canvas. |
| `video-move-unavailable` | The browser cannot move the video element without interrupting playback. |
| `video-controls` | The video has native controls. |
| `video-captions` | The video has a visible text track. |
| `video-encrypted` | The video is encrypted. |
| `video-source-unavailable` | The browser could not load or decode the video. |
| `video-cross-origin` | The browser cannot read video pixels from that origin. |
| `video-frame-unavailable` | The decoded frame could not be prepared for capture. |
| `video-preparation-unavailable` | The video preparation code could not load. |

`<SurfaceCanvas>` skips software/fallback GPUs cleanly under its default
`softwareRendering="page"`, leaving every `Surface` in retained HTML without
loading effects or stalling frames (and tearing down any child capture sources).
On animated or `<video>` Surfaces, pass `liveFallback="page"` alongside `live`
(or `refresh="live"` on `/gpu`) so they stay on the native page when the capture
engine cannot follow live updates (`snapDOM`).

Scene-only visuals (`SceneSurface`) need their own fallback. Keep the content-root
sizing, paint, mask, and hover rules in
[authoring](https://github.com/petekp/munari/blob/v0.7.1/docs/authoring.md).
