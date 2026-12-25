# Observe and animate a Surface

## Read the status

`useSurfaceStatus()` reads a root-entry Surface's status. On `/gpu`, pass
`onStatusChange` to the `Surface`. Both give the same fields:

| Field | Meaning |
|---|---|
| `requestedInScene` | What you passed as `inScene` |
| `presentation` | What the reader sees: `'page'`, `'scene'`, or `null` for neither |
| `sceneReady` | The scene can draw the Surface |
| `isTransitioning` | A handoff is running or preparing |
| `supported`, `reason` | `reason` is the [code](native-fallback.md#status-codes) for why the Surface cannot reach the scene, or `null` when it can |
| `waitingFor` | What a Surface asked into the scene is still waiting for, or `null` |
| `engine` | `'html-in-canvas'`, `'snapdom'`, or `null` when no engine can run |
| `copyBehind` | The scene shows an older copy of the element. Only an `ElementSurface` reports it |

Without a handle, the hook reads the Surface around it, so it throws in the component
that renders the `Surface`. That component creates a handle and passes it down:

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

`useSurfaceHandle()` makes a new handle on each call site. Call it once, in the owner.

These root-entry hooks take the same optional handle:

- `useFreezeSurface()` is `true` while the content is frozen for the scene. Stop your own
  clocks then.
- `useSurfaceProgress()` returns the handoff's progress. `.get()` is the raw 0 to 1 value,
  and `.eased()` is the eased one.
- `useSurfaceCaptureScale()` returns the
  [capture's scale](sharpness.md#finding-why-a-surface-looks-soft).

## Drive the motion yourself

On the root entry, `useSurfaceDriver(step, handle?)` lets your function supply the progress on each frame.
`useSurfaceMotion(step, handle?)` adds the position, a target of 0 or 1, and whether the
scene is showing. Munari still decides when the page copy hides.

To update something from a Surface's final pose, such as its shadow, call
`useSurfaceBeforeRender` inside `Surface.Mesh`. It runs before each render pass, which can
be several times a frame, so do not advance physics in it.
[Postcard](../apps/lab/src/scenes/postcard/PostcardMesh.tsx) is an example.

## Reveal a section when its materials are ready

On `/gpu`, `SurfaceReveal` shows a group of controls together once their materials can
draw. The HTML keeps its place while it waits. Focus reveals the section at once, and so
does `maxWaitMs`, 1500 by default.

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

For a section that swaps its content, such as a tab panel, pass the new content's key as
`contentKey`. Add `keepPrevious` to keep the old panel on screen until the new one is
ready. With `maxWaitMs={0}` the new HTML shows at once.

```tsx
<SurfaceReveal contentKey={tab} keepPrevious>
  {tab === 'materials' ? <MaterialsPanel /> : <FlightPanel />}
</SurfaceReveal>
```

`className` and `style` place the section among its siblings. `contentClassName` and
`contentStyle` lay out its children. `style` takes no `display`, because the section is a
grid that holds the old and new content in one cell.
