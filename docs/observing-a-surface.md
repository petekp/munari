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
| `engine` | `'html-in-canvas'`, `'snapdom'`, [`'direct-media'`](capture-engines.md#turn-on-snapdom) on `/gpu` for eligible images or video, or `null` when there is no engine |
| `copyBehind` | The scene shows an older copy of the element. Only an `ElementSurface` reports it |

Without a handle, the hook reads the Surface around it, so it throws in the component
that renders the `Surface`. That component creates a handle and passes it down:

```tsx
import { Surface, formatSurfaceStatusReason, useSurfaceHandle, useSurfaceStatus, useSurfaceTextureOf } from '@petepetrash/munari'

function Card({ inScene, children }: { inScene: boolean, children: React.ReactNode }) {
  const surface = useSurfaceHandle('card')
  const status = useSurfaceStatus(surface)
  const texture = useSurfaceTextureOf(surface)
  return (
    <>
      <Surface surface={surface} inScene={inScene}>{children}</Surface>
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

The app decides how values change. Munari applies the resulting geometry and
coordinates presentation. A fixed value or a direct drag works without an
animation library.

### External values on WebGPU

This example takes a value in CSS pixels from the app. A changing value wakes
the canvas. `onFrame` reads it when drawing, so an animation does not need a
React render at every step.

```tsx
import { useEffect, useId } from 'react'
import { Surface, SurfaceCanvas, pageShadow, requestGpuFrame } from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'

type Height = {
  get(): number
  subscribe(wake: () => void): () => void
}

export function LiftedCard({ height, children }: { height: Height, children: React.ReactNode }) {
  const id = useId()
  useEffect(() => {
    const wake = () => requestGpuFrame(id)
    const unsubscribe = height.subscribe(wake)
    wake()
    return unsubscribe
  }, [height, id])

  return (
    <SurfaceCanvas id={id} style={{ padding: 32 }}>
      <Surface
        canvasId={id}
        inScene
        effects={[pageShadow()]}
        onFrame={({ basePose, setPose }) => {
          setPose({ ...basePose, z: basePose.z + height.get() })
        }}
      >
        {children}
      </Surface>
    </SurfaceCanvas>
  )
}
```

`Height` is local to this example. Adapt your existing value once and keep its
identity stable. For a [Motion value](https://motion.dev/docs/react-motion-value),
read `value.get()` and subscribe with `value.on('change', wake)`. A library with
an update callback can call `requestGpuFrame(id)` from that callback instead.
Stop the subscription when the component unmounts. Changing only the pose leaves the HTML unchanged.

The [Effects demo](../apps/lab/src/scenes/effects/Effects.tsx) also returns a card to
the page. It draws the flat pose before clearing `inScene`. Check the first
response after idle, reverse the change and verify input after landing.

### Driving a Three.js handoff

On the root entry, `useSurfaceDriver(step, handle?)` lets your function supply the progress on each frame.
`useSurfaceMotion(step, handle?)` adds the position, a target of 0 or 1, and whether the
scene is showing. Munari still decides when the page copy hides.

To update something from a Surface's final pose, such as its shadow, call
`useSurfaceBeforeRender` inside `Surface.Mesh`. It runs before each render pass, which can
be several times a frame, so do not advance physics in it.
The stress page's [three.js handoff](../apps/lab/src/scenes/stress/stressThreeHandoff.tsx) reads each pass this way.

## Show a live control in two places

A `Surface.View` can put a control from a settings page in a toolbar. The button
below has one click handler, one focus target and one capture. Both places
change when you press either one.

```tsx
import { useState } from 'react'
import { Surface, SurfaceCanvas } from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'

export function Sound() {
  const [muted, setMuted] = useState(false)
  return (
    <SurfaceCanvas>
      <Surface.Root>
        <Surface.HTML>
          <section>
            <h2>Sound</h2>
            <button data-munari-anchor="mute" type="button" onClick={() => setMuted(!muted)}>
              {muted ? 'Unmute' : 'Mute'}
            </button>
          </section>
        </Surface.HTML>
        <aside>
          <Surface.View from="mute" style={{ width: 96, height: 44 }} />
        </aside>
      </Surface.Root>
    </SurfaceCanvas>
  )
}
```

Omit `from` to show the whole surface. Add `through` to show the rectangle
spanning two named elements. CSS places each view. It fits the whole region
by default. Use `fit="cover"` for a centered crop or `pointerEvents="none"`
for a preview that ignores input. Keep one `Surface.HTML` per root.

The original HTML stays usable if the scene cannot draw. Views have no children
or separate tab stops. With `drawInScene={false}` on `Surface.HTML`, only the
views draw in the scene. When the final view leaves, the page takes over.

### Move a view with CSS or an animation library

On `/gpu`, `Surface.View` renders a layout div in the page. Give it a
`className`, `style` or a React `ref`. You can also animate a parent with
Motion or Anime.js. Munari follows the box and keeps pointer input aligned
with the displayed region. The app controls timing.

- Use translation and positive scale. Keep the view inside the canvas. A view
  draws the source HTML before its finish or custom shader.
- Size the div with CSS. Its default aspect ratio follows the source region
  through `--munari-view-ratio`. Set `border-radius` or `opacity` on the div.
- A view of a missing anchor draws nothing. The empty div still reserves its
  place in the layout. `[data-munari-view="ready"]` marks a submitted color draw.
- Higher `renderOrder` values draw later. Each view defaults to one above its
  source. One pressed view keeps the drag even over another view.
- Use the original control for keyboard access. Keep every essential action
  available on the page in browsers without capture or WebGPU.

## Reveal a section when its materials are ready

On `/gpu`, `SurfaceReveal` shows a group of controls together once their materials can
draw. The HTML keeps its place while it waits. Focus reveals the section at once, and so
does `maxWaitMs`, 1500 by default.

```tsx
import { Surface, SurfaceCanvas, SurfaceReveal } from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'

function AudioPanel() {
  return (
    <SurfaceCanvas>
      <SurfaceReveal>
        <Surface finish={{ roughness: 0.4 }}><button type="button">Play</button></Surface>
        <Surface finish={{ roughness: 0.6 }}><meter aria-label="Level" value={0.3} /></Surface>
      </SurfaceReveal>
      <SurfaceReveal>
        <Surface finish={{ metalness: 0.7 }}><button type="button">Details</button></Surface>
      </SurfaceReveal>
    </SurfaceCanvas>
  )
}
```

For a section that swaps its content, such as a tab panel, pass the new content's key as
`contentKey`. Add `keepPrevious` to keep the old panel on screen until the new one is
ready. With `maxWaitMs={0}` the new HTML shows at once.

```tsx
import { SurfaceReveal } from '@petepetrash/munari/gpu'

function Panel({ tab, children }: { tab: string, children: React.ReactNode }) {
  return <SurfaceReveal contentKey={tab} keepPrevious>{children}</SurfaceReveal>
}
```

`className` and `style` place the section among its siblings. `contentClassName` and
`contentStyle` lay out its children. `style` takes no `display`, because the section is a
grid that holds the old and new content in one cell.
