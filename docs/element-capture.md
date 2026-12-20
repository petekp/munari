# Capture an element that stays native

```tsx
const capture = useElementCapture()
return (
  <>
    <article ref={capture.ref}>Native selectable content</article>
    <SurfaceCanvas><GlassEffect capture={capture} /></SurfaceCanvas>
  </>
)
```

Import `useElementCapture` from the package. `GlassEffect` is application scene
code: inside it, `useCaptureFrame(capture).get()` reads the latest painted texture,
dimensions, and anchors, or `null` while unavailable. A frame's `anchors` is
`null` when its paint could not place the anchors, or its content yields no
set; the frame's receipt says which. Paints
wake the renderer without causing a React render per frame. The texture is borrowed; consumers do
not dispose it.

The native element remains in place. Attach the ref to an element, `document.body`,
or `document.documentElement`; exclude unsupported content and the capture's own
preview when capturing a document. The copy is rebuilt when the user acts on the
element, when its layout, stylesheets, fonts or images change, and when a
transition ends. A change nobody made on it (data arriving, a store update, a
control elsewhere on the page) is not followed: call `capture.refresh()` from
whatever makes it, or pass `useElementCapture({ live: true })` to follow every
mutation and every running animation. `CaptureContent` instead supplies separately
authored React children or a detached element to a `useCaptureHandle()` identity.

The texture shows a copy of the element that the library keeps beside it, laid
out so its text lands on the same device pixels as the page's. The element
itself is never written to. `frame.width` and `frame.height` are the element's
footprint in CSS px, its border box rounded out to whole device pixels, so an
edge the page paints partway into a pixel keeps that pixel. The texture's
`offset` and `repeat` select the footprint from a slightly larger store, and
`getBounds()` returns the footprint's place on the page, so sample it with `texture(map)` or
`map.sample(uv())` as below. The copy builds in short tasks between frames, and
`get()` returns `null` until the first one is drawn. When the element changes
faster than a copy can finish, the frame keeps the last finished copy, and
`useCaptureStatus(capture).copyBehind` is true until a frame shows the next one.

Some content has no faithful copy. `useCaptureStatus(capture)` then reports
`'unsupported'` with a `code` from the Surface status vocabulary, and
`formatSurfaceStatusReason(code)` gives its English:

| `code` | Content |
| --- | --- |
| `table-part` | A table row, cell or section. Capture the table. |
| `counter-outside` | Content showing a CSS counter whose value comes from outside it, such as a list item with author `counter(list-item)` content. Capture the list. |
| `content-too-large` | More than 1,900 elements, which take about a second to copy. |
| `no-single-box` | An inline element, which can break across lines, or a `display: contents` element, which has no box. Capture an element around it. |
| `unsupported-content` | Embedded documents, media, canvases, custom elements and shadow roots. Exclude them with `exclude`. |
`CaptureContent` requires explicit dimensions for either input. [Veil](https://github.com/petekp/munari/blob/v0.4.1/apps/lab/src/scenes/veil/Veil.tsx) is a complete element-capture caller.

`CaptureContent` children are HTML, so `CaptureContent` with children belongs
in the page tree. Inside `SurfaceCanvas` it throws. There, pass a built element
with `element` instead. For children, create the handle in a page component,
render `CaptureContent` there, and pass the handle to the scene component:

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

The plane is one unit high, and `width / height` gives its aspect. The texture
holds premultiplied color in the page's sRGB encoding. `encodedOutput` draws
it as stored, and `premultipliedAlpha` blends it without multiplying by alpha again. A stock material's `map` reads it as linear and draws it
too bright. See [Materials on a SurfaceCanvas](scene-content.md#materials-on-a-surfacecanvas).

## Refresh from your own observer

An app that watches the element with its own `MutationObserver` to call
`capture.refresh()` should drop the attribute writes that change nothing.
React 19 writes an input's `name` away and back each time it updates the
input, and a refresh for those records rebuilds an unchanged copy.
`withoutRestoredWrites` and `controlsUnchangedSince` from
`@petepetrash/munari/advanced` drop them:

```tsx
import { controlsUnchangedSince, withoutRestoredWrites } from '@petepetrash/munari/advanced'

let controlsUnchanged = controlsUnchangedSince(element)
const observer = new MutationObserver((records) => {
  const changes = withoutRestoredWrites(records, controlsUnchanged)
  controlsUnchanged = controlsUnchangedSince(element)
  if (changes.length > 0) capture.refresh()
})
observer.observe(element, { subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true })
```

Pass `attributeOldValue: true` on every `observe` call. Without old values,
a removed attribute reads as unchanged.

A form control's records are often the only sign that its value or checked
state changed. React toggles a controlled checkbox with the same `name`
writes and sets `checked`, which no attribute shows. So a control's records
are dropped only while every input, textarea and select in the element, the
element included, holds the state `controlsUnchangedSince` read. Read the
controls again after every batch, as above. A reading kept from an earlier
batch matches a checkbox toggled and then toggled back, and loses the second
toggle. Without the second argument, every control record is kept.

A property write that leaves no record, such as a script setting `checked`,
reaches no observer. Call `capture.refresh()` from the code that makes it.

## Draw an element on a `/gpu` canvas

`ElementSurface` from `@petepetrash/munari/gpu` draws the same kept copy
through a `/gpu` material, in the element's place, with no Three.js scene to
write. It reports the refusals above through `onStatusChange`, and three of
its own when the canvas cannot draw the copy where the page draws the element:

| `code` | Placement |
| --- | --- |
| `placement-scroll` | The element scrolls or stays fixed apart from the canvas. Put both in the same scroll container. |
| `placement-transform` | The element or an ancestor is rotated, skewed or flipped. |
| `placement-effect` | An ancestor the canvas does not share has opacity, a filter, a blend, a mask or a clip that cuts the element. |

The [`/gpu` guide](gpu-runtime.md#elementsurface) shows its use, and [Selection](../apps/lab/src/scenes/selection/Selection.tsx)
is a complete caller.

## Run an update behind a capture

`useCaptureTransition` runs an app update behind a shader effect. The page keeps
the live content. The canvas draws a capture of the outgoing state over the target,
the update runs once that capture is on screen, and the live page shows when the
effect ends.

```tsx
const stamps = useCaptureTransition()

<SurfaceCanvas>
  <StampEffect transition={stamps} />
</SurfaceCanvas>
<button onClick={() => stamps.start(card, () => setCount(n => n + 1))}>Stamp</button>
```

`start(target, update)` runs each update once, in request order. With no effect
connected, under reduced motion, or for a target outside the document, the update
runs at once, so a browser without a capture engine needs no extra code. Pass
`useCaptureTransition({ reducedMotion: 'play' })` to run the effect under reduced
motion too. Use it only for a short effect confined to the changed content that
moves nothing, such as a crossfade or a wipe; an effect that moves or warps
content keeps the default. A changed option applies from the commit that
changes it. `finish()`
applies every waiting update and ends running effects. Call it before a state change
that must not wait, such as typing into the target. The update must be synchronous.
A capture of a translucent target shows the live update through it, so give the
target an opaque background. Every wait is bounded at 1 s (decision #77).

The effect component calls `useCaptureTransitionEffect` from
`@petepetrash/munari/advanced` inside a `SurfaceCanvas`. It is provisional and may
change in any release. It returns the `cover` props that the effect's mesh spreads. Pass it the same
transition handle on every render, because it binds the first handle it receives.
[Capture transitions](transition-api.md) describes the effect side, and
[Postcard's stamp](../apps/lab/src/scenes/postcard/PostcardStamp.tsx) is a
working effect.
