# Page layouts and canvases

## Move content between layouts

`usePageTarget()` lets one component return to a different place on the page without
React remounting it. Render `ref={target.ref}` on the slot the content should occupy now.
Pass `target` to `Surface.HTML` on the root entry, or to `Surface` on `/gpu`. A Surface
that always returns to the same slot needs no target.
[Flight](../apps/lab/src/scenes/flight/Flight.tsx) uses one target per card.

## Several canvases

A page with one canvas needs no name. With more, give each `SurfaceCanvas` an `id`, and
give each Surface outside its canvas the matching `canvasId`. A Surface inside a canvas
belongs to that canvas. A reusable component can take its ID from React's `useId`.
If the page hydrates several React roots, give each its own `identifierPrefix`, the same on
the server and the client.

## Scrolling panels with `/gpu`

Put `SurfaceCanvas` inside the element with `overflow: auto`, and let it grow with the
content. The browser then scrolls the headings and the cards together.

```tsx
import { Surface, SurfaceCanvas, type SurfaceFinish } from '@petepetrash/munari/gpu'

type Take = { id: string; name: string; finish: SurfaceFinish }

export function TakeList({ takes }: { takes: readonly Take[] }) {
  return (
    <section style={{ maxHeight: 320, overflow: 'auto' }}>
      <SurfaceCanvas>
        <h2>Takes</h2>
        {takes.map(take => (
          <Surface key={take.id} finish={take.finish}>
            <div style={{ background: 'var(--munari-body)' }}>{take.name}</div>
          </Surface>
        ))}
      </SurfaceCanvas>
    </section>
  )
}
```

## Stacking the `/gpu` canvas

The canvas draws over its wrapper's children at `z-index: 10`, and the wrapper sets no
z-index. Give page chrome that must stay above the scene a higher one. To keep the
canvas's z-index inside the wrapper, pass `style={{ isolation: 'isolate' }}`.

## Handle a press on a mesh

`Surface.Mesh` has no `onClick`, because Munari swallows the browser's click after a press
on a Surface. Set `pointerRoute="relay"` and use `onPointerUp`, `onDoubleClick` or
`onContextMenu`.

A 3D button on the card is a mesh drawn as a child of `Surface.Mesh`. Its `onClick` and
other pointer handlers work, and a press on it does not reach the HTML behind it. A finger
that drags it does not scroll the page. When the browser takes the pointer away, it gets
`onPointerCancel`.

A Surface stops the presses and clicks on it, so `onPointerDown` and `onClick` on a group
around `Surface.Mesh` hear none of them.

## Meshes in front of a Surface

A visible mesh nearer the camera than a Surface takes the pointer wherever it covers the
Surface. The test is Three's raycast against the mesh's geometry. A fully transparent
mesh blocks too.

These let the pointer through:

- A mesh hidden by `visible={false}` on itself, an ancestor or its material.
- A child of the Surface's own mesh with no pointer handler. A child with one, such as
  `onPointerDown`, takes the pointer.
- A mesh lying exactly on the Surface, such as a coplanar decal.
- A mesh on a layer the canvas's raycaster does not test.
- `Points`, `Line` and `Sprite` objects.
- The back of a single-sided mesh.

To let the pointer through any other mesh, such as a shadow plane, give it a `raycast`
that does nothing. A group's `raycast` does not cover its children.

```tsx
import type { BufferGeometry, Material, Object3D } from 'three'

const noHit: Object3D['raycast'] = () => {}

function ShadowPlane({ plane, shadow }: { plane: BufferGeometry, shadow: Material }) {
  return <mesh raycast={noHit} geometry={plane} material={shadow} />
}
```

The raycast tests every triangle of a mesh whose bounds the ray crosses. For a heavy
mesh, use the same `raycast` and put a transparent low-poly mesh in its place.
