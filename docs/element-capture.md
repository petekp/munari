# Capture an element that stays native

On the Three.js entry, `useElementCapture` gives a scene a texture of an element that stays on the page,
where the reader can still select and edit it.

```tsx
import type { ComponentType } from 'react'
import { SurfaceCanvas, useElementCapture, type ElementCapture } from '@petepetrash/munari'

function Article({ GlassEffect }: { GlassEffect: ComponentType<{ capture: ElementCapture }> }) {
  const capture = useElementCapture()
  return (
    <section style={{ position: 'relative' }}>
      <article ref={capture.ref}>Native selectable content</article>
      <SurfaceCanvas pointerMode="surfaces" style={{ position: 'absolute', inset: 0 }}>
        <GlassEffect capture={capture} />
      </SurfaceCanvas>
    </section>
  )
}
```

`GlassEffect` is your scene component. Inside it, `useCaptureFrame(capture).get()`
returns the latest texture with its size and anchors, or `null` before the first one.
A new frame redraws the canvas and does not render React. The library owns the
texture, so do not dispose it.

- Attach the ref to an element, `document.body` or `document.documentElement`. A
  canvas that draws the capture is left out of it.
- The capture stops at the element's border box. An outer shadow or outline on the
  element is not in it.
- A browser without HTML-in-canvas needs [snapDOM](capture-engines.md). Without it,
  `useCaptureStatus(capture)` reports `'unsupported'`.

## When the capture updates

The capture follows the user's input on the element, its layout, stylesheets, fonts
and images, and the end of a transition. It does not follow a change your code makes,
such as new data. Call `capture.refresh()` after one, or pass
`useElementCapture({ live: true })` to follow changes and running animations.
The copy can trail the page, especially on [snapDOM](capture-engines.md#which-engine-and-what-it-adds).

The texture shows a copy of the element. The copy builds in short tasks between
frames. After a change, the frame keeps the last finished copy until the next one is
ready, and `useCaptureStatus(capture).copyBehind` is true until then.

## Place and sample the texture

`frame.width` and `frame.height` are the element's border box in CSS pixels, rounded
out to whole device pixels. `capture.getBounds()` returns that box in the viewport.
The texture is a little larger than the box, and its `offset` and `repeat` select the
box, so sample it with `texture(map)` or `map.sample(uv())`.

The texture holds premultiplied color in the page's sRGB encoding. Return a sample
through `encodedOutput`, as the example below does. A stock material's `map` draws it
too bright. [Materials on a SurfaceCanvas](scene-content.md#materials-on-a-surfacecanvas)
has the rules.

## Capture content that is not on the page

`CaptureContent` captures React children, or an element you built, at the `size` you
give. With children it belongs in the page tree and throws inside a `SurfaceCanvas`.
Create the handle in a page component and pass it to the scene:

```tsx
import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import type { Mesh } from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { texture, uv } from 'three/tsl'
import { CaptureContent, SurfaceCanvas, encodedOutput, useCaptureFrame, useCaptureHandle, type CaptureHandle } from '@petepetrash/munari'

function CapturedPlane({ capture }: { capture: CaptureHandle }) {
  const frame = useCaptureFrame(capture)
  const mesh = useRef<Mesh>(null)
  const map = useMemo(() => texture(), [])
  const material = useMemo(() => {
    const m = new MeshBasicNodeMaterial({ transparent: true, premultipliedAlpha: true })
    m.outputNode = encodedOutput(map.sample(uv()))
    return m
  }, [map])
  useEffect(() => () => material.dispose(), [material])
  useFrame(() => {
    const current = frame.get()
    if (!current || !mesh.current) return
    map.value = current.texture
    mesh.current.scale.x = current.width / current.height
    mesh.current.visible = true
  })
  return (
    <mesh ref={mesh} visible={false} material={material}>
      <planeGeometry />
    </mesh>
  )
}

export function Page() {
  const capture = useCaptureHandle()
  return (
    <>
      <CaptureContent capture={capture} size={[240, 80]}><p>Authored in React</p></CaptureContent>
      <div style={{ position: 'relative', height: 400 }}>
        <SurfaceCanvas><CapturedPlane capture={capture} /></SurfaceCanvas>
      </div>
    </>
  )
}
```

The plane is one unit high, and `width / height` gives its aspect. Inside a
`SurfaceCanvas`, pass a built element as `element` instead of children.

## Content that cannot be captured

`useCaptureStatus(capture)` reports `'unsupported'` with a `code`.
`formatSurfaceStatusReason(code)` explains it in English.

| `code` | Content |
| --- | --- |
| `table-part` | A table row, cell or section. Capture the table. |
| `counter-outside` | Content showing a CSS counter whose value comes from outside it. Capture the list. |
| `content-too-large` | More than 1,900 elements. |
| `no-single-box` | Inline text elements and `display: contents` elements. Capture an element around them. |
| `unsupported-content` | Embedded documents, media, canvases, custom elements, shadow roots and `mask-image`. Leave a subtree out by selector with `exclude`. |

## Refresh from your own observer

React 19 writes an input's `name` away and back each time it updates the input. A
`MutationObserver` that calls `capture.refresh()` would rebuild an unchanged copy for
those records. Two functions from `/advanced` drop them:

```tsx
import { controlsUnchangedSince, withoutRestoredWrites } from '@petepetrash/munari/advanced'

function observe(element: HTMLElement, capture: { refresh(): void }) {
  let controlsUnchanged = controlsUnchangedSince(element)
  const observer = new MutationObserver(records => {
    const changes = withoutRestoredWrites(records, controlsUnchanged)
    controlsUnchanged = controlsUnchangedSince(element)
    if (changes.length > 0) capture.refresh()
  })
  observer.observe(element, {
    subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true,
  })
  return () => observer.disconnect()
}
```

Pass `attributeOldValue: true` on every `observe` call, or a removed attribute reads as
unchanged. Read the controls again after every batch, or a checkbox toggled twice
loses its second change. Setting `checked` or `value` from a script leaves no record, so
call `capture.refresh()` there.

## Draw an element on a `/gpu` canvas

`ElementSurface` from `@petepetrash/munari/gpu` draws the same copy through a `/gpu`
material, in the element's place. The [`/gpu` guide](gpu-runtime.md#elementsurface)
shows it.

## Run an update behind a capture

`useCaptureTransition` hides an app update behind a shader effect. The canvas draws a
capture of the old state over the target. Your update runs once that capture is on
screen, and the live page shows when the effect ends.

```tsx
import { useRef, useState, type ComponentType } from 'react'
import { SurfaceCanvas, useCaptureTransition, type CaptureTransition } from '@petepetrash/munari'

function Counter({ StampEffect }: { StampEffect: ComponentType<{ transition: CaptureTransition }> }) {
  const stamps = useCaptureTransition()
  const card = useRef<HTMLButtonElement>(null)
  const [count, setCount] = useState(0)

  return (
    <section style={{ position: 'relative' }}>
      <SurfaceCanvas pointerMode="surfaces" style={{ position: 'absolute', inset: 0 }}>
        <StampEffect transition={stamps} />
      </SurfaceCanvas>
      <button ref={card} type="button" style={{ background: 'white' }}
        onClick={() => stamps.start(card.current, () => setCount(n => n + 1))}>
        Stamp {count}
      </button>
    </section>
  )
}
```

- `start(target, update)` runs each update once, in order. Call it from an event
  handler or an effect. If the effect cannot run, the update still does.
- `finish()` applies every waiting update and ends running effects. Call it before a
  change that must not wait, such as typing into the target.
- The update must be synchronous. A state change inside `startTransition` or after an
  `await` misses the capture of the new state.
- Give the target an opaque background, or the live update shows through its capture.
- Under reduced motion the update runs at once. Pass `{ reducedMotion: 'play' }` only
  for a short effect that moves nothing, such as a crossfade.
- Each capture request, and the first request in the queue, waits at most 1 s
  ([decision #77](decisions/handoff.md#77)).

### Write the effect

Your `StampEffect` supplies the snapshots, texture storage, shader and animation.
Munari waits for the outgoing image to cover the target before applying the update.
The `/advanced` hook is provisional. Its shape may change in any release.

```tsx
import type { CaptureTransition } from '@petepetrash/munari'
import {
  useCaptureTransitionEffect, type CaptureTransitionRun, type CaptureTransitionSnapshot,
} from '@petepetrash/munari/advanced'

type Stamp = {
  busy(): boolean
  snapshot(target: HTMLElement): CaptureTransitionSnapshot | null
  copy: CaptureTransitionRun['copy']
  play(): void
  stop(): void
}

function useStamp(transition: CaptureTransition, stamp: Stamp) {
  return useCaptureTransitionEffect(transition, {
    accept: ({ target }) => {
      if (stamp.busy()) return 'wait'
      const before = stamp.snapshot(target)
      if (!before) return 'skip'
      return {
        before,
        after: () => target.isConnected ? stamp.snapshot(target) : null,
        copy: (frame, side) => stamp.copy(frame, side),
        ready: () => stamp.play(),
        abort: () => stamp.stop(),
      }
    },
    finish: () => stamp.stop(),
  })
}
```

Inside `StampEffect`, call `const { cover } = useStamp(transition, stamp)` and
spread `{...cover}` on the mesh that draws the stamp. The [transition test scene](../apps/lab/src/scenes/stress/stressCaptureTransition.tsx)
shows how to capture, copy and draw both states.

- Pass the same transition on every render, and connect one effect to it. A second
  effect throws.
- Copy the texture in `copy`, because the library reuses it.
- Draw the `before` copy on the `cover` mesh as soon as `copy` returns. That draw
  releases the update.
- If the target leaves the document after the captures, end the run yourself.
- Build the snapshot with `createVisualCopy(element)` from `/advanced`. Give it the
  target's size, the theme class it inherits and an opaque background. Write any
  `:focus` style onto it, because the copy has no focus.

`createVisualCopy` returns the copy as `node`, inert and with its field values, canvas
pixels and hover state. For embedded documents, media, custom elements and shadow
roots it returns a `refused` code instead, unless its `replace` option stands in for
them. After you insert the copy, call `attached()`
to restore scroll offsets and animation poses. For a copy you refresh, call
`installIn(parent)` instead, which updates the copy `parent` already shows.

The stress page's [capture transition](../apps/lab/src/scenes/stress/stressCaptureTransition.tsx)
is a working effect.
