# Add custom scene content

Use the Three.js entry when HTML shares a scene with your own meshes or cameras.
The examples assume a sized `SurfaceCanvas` on the page, as in the
[Three.js example](../README.md#in-a-threejs-scene).

```tsx
import { useId, type ReactNode } from 'react'
import { Surface, SurfaceCanvas } from '@petepetrash/munari'

type CardProps = { selected: boolean, card: ReactNode, parts: ReactNode, lights: ReactNode }

function CardScene({ selected, card, parts, lights }: CardProps) {
  const id = useId()
  return (
    <>
      <Surface.Root inScene={selected} canvasId={id}>
        <Surface.HTML>{card}</Surface.HTML>
        <Surface.Scene>
          <Surface.Mesh>{parts}</Surface.Mesh>
        </Surface.Scene>
      </Surface.Root>
      <SurfaceCanvas id={id} pointerMode="surfaces" style={{ position: 'absolute', inset: 0 }}>
        {lights}
      </SurfaceCanvas>
    </>
  )
}
```

Pass the HTML as `card`, the 3D parts that move with it as `parts`, and R3F lights
as `lights`. `Surface.Mesh` draws the captured HTML and carries its
input. The [cutaway scene](../apps/lab/src/scenes/cutaway-prototype/CutawayPrototype.tsx)
is a full version.

- `Surface.Scene` adds its children to the shared canvas. Put cameras and lights that
  Surfaces share under `SurfaceCanvas`.
- Pass `placement="manual"` to place a mesh with normal R3F geometry and transforms.
- For several pieces of HTML that move together, give each `Surface.HTML` a `part` name
  and select it on its mesh. A material that samples other parts lists them in
  `sampledParts`. The [Logo scene](../apps/lab/src/scenes/logo/logoScene.tsx) does this.

## HTML with no place on the page

`SceneSurface` draws HTML that exists only in the scene, such as a label:

```tsx
import { SceneSurface, SurfaceCanvas } from '@petepetrash/munari'

const label = <SurfaceCanvas camera={{ position: [0, 0, 5] }}>
  <group position={[0, 0.5, 0]}>
    <SceneSurface size={[240, 80]}>
      <div style={{ width: 240, height: 80, background: 'white' }}>Scene label</div>
    </SceneSurface>
  </group>
</SurfaceCanvas>
```

`size` is the capture size in CSS pixels. The mesh is one scene unit high, and the group
around it sets its position and scale. For your own materials, geometry or parts, use
`SceneSurface.Root`, `.HTML` and `.Mesh`. That mesh is 1 by 1, so scale it to the
aspect of the HTML. Nothing shows where capture is unavailable, so
check `useCaptureSupport()` and render a fallback if the content matters.

## Map a pointer into the scene

The scene's origin is the centre of its canvas. `getCanvasViewport(canvasId)` reads
where the canvas is on the page now, and `screenToPlane` maps a client point onto a
plane at the z you give:

```tsx
import { SurfaceCanvas, getCanvasViewport, screenToPlane } from '@petepetrash/munari'
import { Vector3, type Object3D } from 'three'

<SurfaceCanvas id="stage" orthographic camera={{ zoom: 1, position: [0, 0, 500] }} />

function moveMarker(marker: Object3D, event: PointerEvent) {
  const viewport = getCanvasViewport('stage')
  if (!viewport) return // no canvas with that id, or it has no renderer yet
  marker.position.copy(screenToPlane(event.clientX, event.clientY, viewport, 0, new Vector3()))
}
```

The mapping needs a camera on the z axis that looks down it and shows one world unit
per CSS pixel at z = 0. An orthographic camera with `zoom: 1` does. A perspective
camera does at `z = viewport.cameraZ`; R3F's default camera is much closer.

## Follow a drag on `window` in the capture phase

With `pointerMode="surfaces"`, a press on a Surface belongs to the canvas until it is
released. Until then the browser's `pointermove`, `pointerup` and `pointercancel` stop in
the document's capture phase. Add `window` listeners that must hear them with
`{ capture: true }`.

## Materials on a SurfaceCanvas

`SurfaceCanvas` expects premultiplied color, and it draws TSL node materials only, not
GLSL. Opaque materials need nothing special. For the rest:

- A stock material that is translucent, such as a fading `meshBasicMaterial`, sets
  `premultipliedAlpha: true`, or it draws too dark. `Surface.Mesh` sets it on the
  material you pass.
- A custom `outputNode` returns its color through `premultipliedOutput` for linear color,
  or `encodedOutput` for color already in sRGB.
- A Surface capture is premultiplied sRGB. Return a sample through `encodedOutput`, or
  decode it with `decodeSurfaceColor`, work in linear light, and return it through
  `premultipliedOutput`. In a `colorNode` or a stock `map`, translucent pixels draw too
  dark.
- A material that samples the canvas, such as Three's transmission, reads premultiplied
  sRGB. Divide by alpha and decode it before use. A finish with `transmission` does this.

[Decision #72](decisions/renderer.md#72) has the reasons.

### A custom material on Surface.Mesh

Build the material in a component that calls `useSurfaceNodes()`, and pass the component
as `material`:

```tsx
import { useEffect, useMemo } from 'react'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { materialOpacity, uv, vec3, vec4 } from 'three/tsl'
import { Surface, applyCornerMask, decodeSurfaceColor, premultipliedOutput, useSurfaceNodes } from '@petepetrash/munari'

function TintMaterial() {
  const surface = useSurfaceNodes()
  const material = useMemo(() => {
    const m = new MeshBasicNodeMaterial({ transparent: true, premultipliedAlpha: true })
    const sample = decodeSurfaceColor(applyCornerMask(surface.map.sample(uv()), surface.radiusMask()))
    const tinted = vec4(sample.rgb.mul(vec3(0.5, 1, 1)), sample.a)
    m.outputNode = premultipliedOutput(tinted.mul(materialOpacity))
    return m
  }, [surface])
  useEffect(() => () => material.dispose(), [material])
  return <primitive object={material} attach="material" />
}

function TintedCard({ children }: { children: React.ReactNode }) {
  return (
    <Surface.Root inScene>
      <Surface.HTML>{children}</Surface.HTML>
      <Surface.Scene>
        <Surface.Mesh material={<TintMaterial />} />
      </Surface.Scene>
    </Surface.Root>
  )
}
```

`surface.map` is the capture. `applyCornerMask` cuts the Surface's rounded corners, and
takes the sample before decoding. The [anchored button example](../apps/lab/src/examples/AnchoredButton.tsx)
uses the same approach to tint a control and draw a bezel around it.

- `surface.map.sample(uv)` reads the border box at uv 0 to 1. Do not rebuild the node as
  `texture(surface.map.value, uv)`. The texture is larger than the box when the root has
  an outline or a shadow.
- Multiply your output by `materialOpacity` from `three/tsl`, because Munari fades the
  outline and shadow by the material's opacity too.
- `useSurfaceNodes()` works only in the component passed as `material`.
- `material` also takes a material instance that you own and dispose. An instance that
  shows the capture reads it from `useSurfaceTextureOf(handle)`.
- A JSX tag such as `<meshBasicNodeMaterial />` throws "is not part of the THREE
  namespace" until you register it with R3F's `extend()`.
- For a lit slab, pass a `finish` instead, such as
  `finish={{ color: null, roughness: 0.4 }}`.

### First draws and Surface.Prewarm

A mesh first draws once its render pipelines are built. A shader the browser has not
cached can take a few hundred milliseconds, and the content waits on the page until
then. To build ahead, mount `Surface.Prewarm` with meshes that wear the same materials:

```tsx
import { Surface, SurfaceCanvas } from '@petepetrash/munari'

function Warmup({ material, ready }: { material: React.ReactNode, ready: () => void }) {
  return (
    <SurfaceCanvas>
      <Surface.Prewarm onReady={ready}>
        <mesh>
          <planeGeometry />
          {material}
        </mesh>
      </Surface.Prewarm>
    </SurfaceCanvas>
  )
}
```

The meshes are never drawn, and `onReady` fires once every build has finished. Keep
`Surface.Prewarm` mounted while a Surface may need its pipelines, because three deletes a
pipeline nothing uses.

Three reuses a pipeline only when these match:

- the material's shader, blending and `side`
- the geometry's attributes
- `alpha`, which takes the same value as on the `Surface.Mesh`
- `alphaToCoverage`, which the stand-in material needs when the `Surface.Mesh` has
  `alpha="opaque"` and rounded corners

Name each `uniformArray` with `setName`, unique within its material. Otherwise each
instance of the material gets a different shader and builds its own pipeline.

Three also builds each material instance on the main thread the first time it draws. To
move that work off the first draw too, create the instance early and give the same one
to `Surface.Prewarm` and the mesh, as the logo scene does in
[logoPrewarm.tsx](../apps/lab/src/scenes/logo/logoPrewarm.tsx).

In an R3F `Canvas` of your own, `Surface.Mesh` and `Surface.Prewarm` wait for a module
to load. Put a `Suspense` boundary above that `Canvas`, or the page stops updating until
the module arrives.

## Draw Surfaces through a compositor

When your compositor draws Surfaces into a render target first, Munari cannot see them
reach the screen, so the page never lets go. Attach `useSurfaceOutput` to the final mesh:

```tsx
import type { Material, RenderTarget } from 'three'
import { useSurfaceOutput } from '@petepetrash/munari/advanced'

function FinalPass({ sceneTarget, compositeMaterial }: {
  sceneTarget: RenderTarget
  compositeMaterial: Material
}) {
  const output = useSurfaceOutput([sceneTarget])
  return (
    <mesh {...output} material={compositeMaterial}>
      <planeGeometry args={[2, 2]} />
    </mesh>
  )
}
```

`sceneTarget` is the target that holds the Surface draws. List every such target.

- Draw the other passes before the final mesh, not from inside its material.
- Do not clear a listed target's color before the final draw, even in part.
- Keep the final mesh out of a `BundleGroup`, which skips the mesh callbacks.
- The hook trusts the targets you list. It does not check that your shader shows them.

## Renderer settings

`gl` passes options to the `WebGPURenderer` that `SurfaceCanvas` creates. Two decide most
of a canvas's GPU memory. Both default to `true`:

```tsx
import { SurfaceCanvas } from '@petepetrash/munari'

const canvas = <SurfaceCanvas gl={{ antialias: false, depth: false }} />
```

- `antialias` smooths triangle edges. With `depth`, it takes 32 bytes per canvas pixel,
  about 160 MB for a 1440 by 900 window at pixel ratio 2. Turn it off when no triangle
  edge shows, as with a full-screen shader or HTML square to the camera.
- `depth` is half of that. Turn it off when nothing needs depth testing.

## A renderer your app creates

Three's `WebGPURenderer` runs its own animation frame loop from `init()` until
`dispose()`, even when nothing draws. `SurfaceCanvas` stops it for its own renderer. For
yours, take over the frames:

```ts
import { takeRendererFrames } from '@petepetrash/munari/advanced'
import { WebGPURenderer } from 'three/webgpu'

import type { Camera, Scene } from 'three'

async function start(canvas: HTMLCanvasElement) {
  const renderer = new WebGPURenderer({ canvas })
  await renderer.init()
  const frames = takeRendererFrames(renderer)
  return {
    draw(scene: Scene, camera: Camera) {
      frames?.step()
      renderer.render(scene, camera)
    },
    dispose() {
      frames?.release()
      renderer.dispose()
    },
  }
}
```

Call `step()` once before each frame you draw. It advances the time that TSL's `time`
reads, and `deltaTime` then spans the time since your last drawn frame. `release()`
restarts three's loop.

`takeRendererFrames` throws if the renderer is not initialized, is drawing a WebXR
session, or has its frames taken already. It returns null on a version of three without
the loop it stops ([decision #87](decisions/canvas-frames.md#87)).
