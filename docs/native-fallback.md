# When enhanced rendering is unavailable

A `Surface` keeps its HTML native while its renderer is unavailable or preparing.
Use `supportsCapture()` or `useCaptureSupport()` to check capture capability.
Use `onPresentationChange` to choose the action's native or scene path from the
current presentation. If the first gesture itself requests the scene, use
renderer readiness to decide whether to start it. The root Three.js
`SurfaceCanvas` reports renderer startup with `onCreated`. The `/gpu` canvas
reports it with `onReady`. Keep the action available on the page while the
renderer is unavailable or starting.

Pass `onStatusChange` to a `/gpu` `Surface`, or read `useSurfaceStatus` on the
root entry, to observe its requested and actual presentation. Both entries
report the same `SurfaceStatus`. The `/gpu` callback reports an initial status
and then each change, even while the same presentation holds the content.
A Surface with `exclusive={false}` reports `presentation: null` until the scene
draws it.

A status names at most one code. `reason` is a refusal: the Surface stays on the
page until the author or the browser changes something, and `supported` is
then `false`. `waitingFor` is a wait: a supported Surface asked into the scene
still shows its page and will move without any change. A refusal outranks a
wait, and a deliberate page request or an accepted scene presentation has both
set to `null`. Import `formatSurfaceStatusReason(code)` from either entry to
display the explanation. Adding a previously absent `/gpu` callback reports
the current status. Replacing an enabled callback reports the next change.

```tsx
import { Surface, formatSurfaceStatusReason } from '@petepetrash/munari/gpu'

<Surface inScene onStatusChange={({ reason, waitingFor }) => {
  const code = reason ?? waitingFor
  if (code) console.info(formatSurfaceStatusReason(code))
}}>
  <button>Continue</button>
</Surface>
```

To tell a visitor that a page's effects cannot draw in this browser, read
`useSurfaceBrowserRefusal()` anywhere on the page. Both the root entry and
`/gpu` export it. It returns a refusal that the browser causes for any
mounted Surface or three.js `SurfaceCanvas`:
`capture-unavailable`, `adapter-unavailable`, `renderer-unavailable`,
`software-rendering`, `video-capture-engine` or `video-move-unavailable`. When
Surfaces are refused for different reasons, the first in that list wins. It
returns `null` while the browser refuses none. A refusal the page itself
causes, such as `table-part` or a material that failed to load
(`material-unavailable`), does not count, so the notice never blames the
browser for the page's own fault. No Surface needs a status callback for this.

Keep a live region mounted and change its text, because screen readers often
skip a region that mounts with its text already in it.

```tsx
import { formatSurfaceStatusReason, useSurfaceBrowserRefusal } from '@petepetrash/munari'

function EffectsNotice() {
  const refusal = useSurfaceBrowserRefusal()
  return <p role="status">{refusal ? formatSurfaceStatusReason(refusal) : null}</p>
}
```

| Wait code (`waitingFor`) | What the Surface is doing |
| --- | --- |
| `canvas-missing` | Waiting for a mounted `SurfaceCanvas` for the canvas ID or inherited host. |
| `preparing` | Waiting for the renderer, capture, or first accepted scene frame. |
| `offscreen` | Outside the canvas capture area (`/gpu`). |

| Refusal code (`reason`) | Why the Surface stays on the page |
| --- | --- |
| `capture-unavailable` | The installed capture engine cannot run here. |
| `adapter-unavailable` | WebGPU could not provide an adapter (`/gpu`). |
| `software-rendering` | `softwareRendering="page"` skips the software adapter. |
| `renderer-unavailable` | The scene's renderer could not start or recover. |
| `material-unavailable` | The current material rejected preparation. |
| `material-attributes-missing` | The current material reads a vertex attribute the scene's `onFrame` did not set with `setExtraAttribute`, or set with another length than one value per vertex (`/gpu`). |
| `live-fallback` | Live content stays native, as requested, when the capture engine cannot follow updates. |
| `form-explicit-association` | A control has an explicit `form` attribute. |
| `form-owner-outside` | A control's form is outside the Surface. |
| `form-unowned-radio` | A named radio group has no containing form. |
| `unsupported-content` | The content holds an embedded document, audio, or custom or shadow DOM. |
| `video-unsupported` | The root entry keeps video on the page; the `/gpu` entry can move it. |
| `video-capture-engine` | Video handoff requires HTML-in-canvas. |
| `video-move-unavailable` | The browser cannot move the video element without interrupting playback. |
| `video-controls` | The video has native controls. |
| `video-captions` | The video has a visible text track. |
| `video-encrypted` | The video is encrypted. |
| `video-source-unavailable` | The browser could not load or decode the video. |
| `video-cross-origin` | The browser cannot read video pixels from that origin. |
| `video-frame-unavailable` | The decoded frame could not be prepared for capture. |
| `video-preparation-unavailable` | The video preparation code could not load. |

The `/gpu` entry checks content only once the Surface is asked into the scene,
so a content refusal there appears with the request. Capture, renderer and
material refusals appear at rest on both entries.

`<SurfaceCanvas>` skips software/fallback GPUs cleanly under its default
`softwareRendering="page"`, leaving every `Surface` in retained HTML without
loading effects or stalling frames (and tearing down any child capture sources).
On animated or `<video>` Surfaces, pass `liveFallback="page"` alongside `live`
(or `refresh="live"` on `/gpu`) so they stay on the native page when the capture
engine cannot follow live updates (`snapDOM`).

Scene-only visuals (`SceneSurface`) need their own fallback. Keep the content-root
sizing, paint, mask, and hover rules in
[authoring](https://github.com/petekp/munari/blob/v0.8.0/docs/authoring.md).
