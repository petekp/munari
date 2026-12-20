# Observe and animate a Surface

| Read | Meaning |
|---|---|
| `useSurfaceStatus().requestedInScene` | The author's boolean intent, including fallback |
| `presentation` | Accepted `page` or `scene` hold; `null` if none exists |
| `sceneReady` | Required sources and preparation draws are ready |
| `isTransitioning` | The handoff is progressing or awaiting preparation |
| `supported`, `reason` | Whether the Surface can reach the scene; `reason` is the refusal code when it cannot, such as `'capture-unavailable'`, and null otherwise |
| `waitingFor` | While a supported Surface asked into the scene still shows its page: `'canvas-missing'`, `'offscreen'` or `'preparing'`; null otherwise |
| `engine` | `'html-in-canvas'` or `'snapdom'`; `null` when no engine can run |
| `copyBehind` | An ElementSurface's element changed before a newer copy of it finished, so the scene still draws the last finished copy; false once the scene draws the next copy, and always false for a Surface |
| `useFreezeSurface()` | Content is frozen for the scene (any part without `live`, every part on snapDOM, and a `live` part until the scene's first frame); stop your own clocks |
| `useSurfaceCaptureScale()` | Texels per CSS pixel the capture is cut at, `[x, y]`; the device scale for a Surface drawn 1:1. See [Finding why a Surface looks soft](sharpness.md#finding-why-a-surface-looks-soft) |
| `useSurfaceProgress().get()` | Raw 0..1 motion, identical to driver input |
| `useSurfaceProgress().eased()` | The explicitly eased version of that motion |

When no engine can run, `supported` is `false` and `reason` is
`'capture-unavailable'`. See [Requirements](../README.md#requirements) for browser support and
[Capture engines](capture-engines.md) to enable snapDOM. A skipped software GPU
(`softwareRendering="page"` on `SurfaceCanvas`) reports `'software-rendering'`,
and a live Surface held on the page (`liveFallback="page"` under snapDOM)
reports `'live-fallback'`. Those refusals take precedence over a content
refusal such as `'unsupported-content'`, which appears only when the engine and
renderer can run. `formatSurfaceStatusReason(code)` turns any code into an
English sentence for display.

`useSurfaceStatus()` without a handle reads the nearest enclosing Surface, so it
throws in the component that renders the `Surface`. That component creates the
handle and passes it down:

```tsx
import { Surface, formatSurfaceStatusReason, useSurfaceHandle, useSurfaceStatus, useSurfaceTextureOf } from '@petepetrash/munari'

function Card({ inScene }: { inScene: boolean }) {
  const surface = useSurfaceHandle('card')
  const status = useSurfaceStatus(surface)
  const texture = useSurfaceTextureOf(surface)
  return (
    <>
      <Surface surface={surface} inScene={inScene}><CardContent /></Surface>
      <p>{status.supported ? `${status.presentation}, texture ${texture ? 'ready' : 'pending'}` : formatSurfaceStatusReason(status.reason)}</p>
    </>
  )
}
```

`useSurfaceHandle()` creates a new identity. It does not return the enclosing
Surface's, so call it once in the owner and pass the handle to `Surface`.
Children of the `Surface` can call the same hooks with no handle.

`onPresentationChange` uses `page | scene | null`; `onMotionComplete` and a driver's
string target use `page | scene`. `useSurfaceDriver(step, handle?)` supplies a raw
progress value. `useSurfaceMotion(step, handle?)` supplies `position`, a numeric
0/1 target, and `scenePresented`. The protocol still decides when the page releases.
Without a handle, these hooks read the nearest Surface identity.

`useSurfaceBeforeRender` belongs inside `Surface.Mesh`. It runs after pose writers
and world-matrix updates, before each render pass, with the actual camera and render
target. It may run several times per animation frame. Advance physics in the frame
step; update shadows or other companions here. `canvasMayDraw` permits the upcoming
draw and is separate from an accepted presentation receipt.
[Postcard](https://github.com/petekp/munari/blob/v0.4.1/apps/lab/src/scenes/postcard/PostcardMesh.tsx) demonstrates this boundary.

## Reveal a section when its materials are ready

On `/gpu`, wrap the controls that should first appear together in `SurfaceReveal`. Sibling sections share one canvas and light. Each section waits for its own visible Surfaces. Its HTML stays mounted and keeps its place while the materials prepare.

```tsx
import { Surface, SurfaceCanvas, SurfaceReveal } from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'

<SurfaceCanvas>
  <SurfaceReveal>
    <Surface finish={toolbarFinish}><Toolbar /></Surface>
    <Surface finish={meterFinish}><LevelMeter /></Surface>
  </SurfaceReveal>
  <SurfaceReveal>
    <Surface finish={inspectorFinish}><Inspector /></Surface>
  </SurfaceReveal>
</SurfaceCanvas>
```

Focus reveals the section immediately. A control that needs to stay native can appear as HTML alongside its finished neighbors. If preparation stalls, the section shows available content after `maxWaitMs` (default 1500). Without JavaScript the server-rendered HTML is available. Before hydration, a focused section stays visible while it has focus. After hydration, revealing a section is permanent for that mount. Later controls and finishes load normally. Keep the controls inside their section; a Surface whose page target is mounted elsewhere releases the wait.

A section that swaps its content, such as a tab panel, takes the new content's key as `contentKey`. Each new key starts a new reveal. Add `keepPrevious` to keep the old panel on screen, inert, until the new one appears, instead of a blank wait. Set `maxWaitMs={0}` to show the new HTML at once, with each Surface showing its page look until it can draw.

```tsx
<SurfaceReveal contentKey={tab} keepPrevious>
  {tab === 'materials' ? <MaterialsPanel /> : <FlightPanel />}
</SurfaceReveal>
```

The section is a one-cell grid that holds the old and the new content in the same box. `className` and `style` place the section among its siblings, and its `style` takes no `display`. `contentClassName` and `contentStyle` lay out the children, as if they were on a `div` that holds them. A replaced content keeps the layout it was shown with.

```tsx
<SurfaceReveal className="toolbar" contentStyle={{ display: 'flex', gap: 8 }}>
  <Surface>…</Surface>
  <Surface>…</Surface>
</SurfaceReveal>
```
