# When effects are unavailable

A page-backed `Surface` shows its HTML while the renderer starts. When the
browser cannot present the scene, keep the action available on the page.
Test both paths. A single custom effect can also fail independently while
the card stays in the scene.

- `supportsCapture()` and `useCaptureSupport()` say whether the browser can capture HTML.
- `onCreated` on the root `SurfaceCanvas`, and `onReady` on the `/gpu` one, run when the
  renderer has started. They do not confirm a particular Surface has been drawn.
- `onPresentationChange` says whether the reader sees the page or the scene.
- A Three.js `SceneSurface` or a `/gpu` `Surface` with `exclusive={false}` has no page slot. Provide a
  [fallback of your own](scene-content.md#html-with-no-place-on-the-page).

## Tell the reader

`useSurfaceBrowserRefusal()` returns the code for why this browser cannot draw the page's
effects, or `null`. It ignores refusals that the page's own content causes. Both entries
export it.

```tsx
import { formatSurfaceStatusReason, useSurfaceBrowserRefusal } from '@petepetrash/munari'

function EffectsNotice() {
  const refusal = useSurfaceBrowserRefusal()
  return <p role="status">{refusal ? formatSurfaceStatusReason(refusal) : null}</p>
}
```

Keep the live region mounted and change its text. Screen readers often skip a region that
mounts with its text already in it.

## Status codes

A [Surface's status](observing-a-surface.md#read-the-status) names at most one code.
`waitingFor` ends on its own. `reason` is a refusal, and the Surface stays on the page until
something changes. `formatSurfaceStatusReason(code)` turns either into a sentence.

```tsx
import { Surface, formatSurfaceStatusReason } from '@petepetrash/munari/gpu'

<Surface inScene onStatusChange={({ reason, waitingFor }) => {
  const code = reason ?? waitingFor
  if (code) console.info(formatSurfaceStatusReason(code))
}}>
  <button>Continue</button>
</Surface>
```

| `waitingFor` | The Surface is waiting for |
| --- | --- |
| `canvas-missing` | a `SurfaceCanvas` with its `canvasId` to mount |
| `preparing` | the renderer, the capture or the first frame |
| `offscreen` | the reader to scroll it near the viewport (`/gpu`) |

| Refusal code (`reason`) | Why the Surface stays on the page |
| --- | --- |
| `capture-unavailable` | The installed capture engine cannot run here. |
| `adapter-unavailable` | WebGPU could not provide an adapter (`/gpu`). |
| `software-rendering` | `softwareRendering="page"` skips the software adapter. |
| `renderer-unavailable` | The scene's renderer could not start or recover. When a `/gpu` canvas could not download its code, Munari keeps trying, and the canvas starts once the code arrives. |
| `material-unavailable` | The current material rejected preparation, or code or a texture it needs could not load. Munari keeps trying to load it. |
| `material-attributes-missing` | The current material reads a vertex attribute the scene's `onFrame` did not set with `setExtraAttribute`, or set with another length than one value per vertex (`/gpu`). |
| `live-fallback` | Live content stays native, as requested, when the capture engine cannot follow updates. |
| `form-explicit-association` | A control has an explicit `form` attribute. |
| `form-owner-outside` | A control's form is outside the Surface. |
| `form-unowned-radio` | A named radio group has no containing form. |
| `unsupported-content` | The content holds an embedded document, audio, or custom or shadow DOM. |
| `video-unsupported` | The root entry keeps video on the page; the `/gpu` entry can move it. |
| `video-capture-engine` | Capturing a video as part of HTML requires HTML-in-canvas. A [standalone video](capture-engines.md#turn-on-snapdom) may qualify for direct media. |
| `video-move-unavailable` | The browser cannot move the video element without interrupting playback. |
| `video-controls` | The video has native controls. |
| `video-captions` | The video has a visible text track. |
| `video-encrypted` | The video is encrypted. |
| `video-source-unavailable` | The browser could not load or decode the video. |
| `video-cross-origin` | The browser cannot read video pixels from that origin. |
| `video-frame-unavailable` | The decoded frame could not be prepared for capture. |
| `video-preparation-unavailable` | The video preparation code could not load. Munari keeps trying to load it. |

On `/gpu`, a refusal that the content causes appears once the Surface is asked into the
scene. [Element capture](element-capture.md#content-that-cannot-be-captured) and
[ElementSurface](gpu-runtime.md#elementsurface) list the codes for an element that cannot be
captured or placed.
