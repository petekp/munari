# Add custom scene content

The snippets from here on assume a sized `SurfaceCanvas` is mounted on the page,
as in the [first example](../README.md#your-first-surface). Use the explicit composition form when the effect needs
its own meshes or logic:

```tsx
<Surface.Root inScene={selected} canvasId="controls">
  <Surface.HTML><ControlBoard /></Surface.HTML>
  <Surface.Scene>
    <Surface.Mesh>
      <ControlsHardware />
    </Surface.Mesh>
  </Surface.Scene>
</Surface.Root>

<SurfaceCanvas id="controls"><ControlsLights /></SurfaceCanvas>
```

`ControlBoard`, `ControlsHardware`, and `ControlsLights` are application components
in this example. The first draws HTML; the second supplies the physical controls
and their motion; the third supplies ordinary R3F lights. Munari's `Surface.Mesh`
draws the captured HTML and provides its texture, named anchors, and input mapping.
See the complete [Controls caller](../apps/lab/src/scenes/controls/Controls.tsx).

`Surface.Scene` retains custom children through preparation, reversal, and return.
It contributes to the shared canvas rather than creating another renderer. Declare
it before it is requested. Shared cameras and lights belong under `SurfaceCanvas`.
Use `placement="manual"` and normal R3F geometry/transforms for scene-owned placement.
`group`, `mesh`, and `planeGeometry` are R3F's Three.js elements.

For several pieces of HTML that must transfer together, give each `Surface.HTML`
a distinct `part` name and select that part on its mesh. `sampledParts` records
additional sources sampled by a material. A manual pointer proxy cannot claim
those draw receipts. [Knobs](../apps/lab/src/scenes/knobs/Knobs.tsx) and
[Logo](../apps/lab/src/scenes/logo/Logo.tsx) show coordinated parts and anchors.

## Map a pointer into the scene

The scene's origin is the centre of its canvas. `getCanvasViewport(canvasId)` reads
where the canvas is on the page now, and `screenToPlane` maps a client point onto a
plane at the z you give:

```tsx
import { SurfaceCanvas, getCanvasViewport, screenToPlane } from '@petepetrash/munari'
import { Vector3 } from 'three'

<SurfaceCanvas id="stage" orthographic camera={{ zoom: 1, position: [0, 0, 500] }} />

function onPointerMove(event: PointerEvent) {
  const viewport = getCanvasViewport('stage')
  if (!viewport) return // no canvas with that id, or it has no renderer yet
  marker.position.copy(screenToPlane(event.clientX, event.clientY, viewport, 0, new Vector3()))
}
```

The mapping needs a camera on the z axis that looks down it and shows one world unit
per CSS pixel at z = 0. An orthographic camera with `zoom: 1` does. A perspective
camera does at `z = viewport.cameraZ`; R3F's default camera is much closer.

## Follow a drag on `window` in the capture phase

With `pointerMode="surfaces"`, a press on a Surface mesh belongs to the canvas
until it is released. Until then, the canvas pointer gate stops the browser's
`pointermove`, `pointerup` and `pointercancel` in the document's capture
phase and sends R3F a copy, whose `isTrusted` is false. So a scene that follows
the drag with `window` listeners adds them with `capture: true` to hear the
browser's own events.

## Materials on a SurfaceCanvas

`SurfaceCanvas` converts each fragment to the canvas's sRGB encoding and
blends it there, as `WebGLRenderer` did. The conversion expects premultiplied
color:

- A stock material that draws its own translucency, such as a fading
  `meshBasicMaterial`, sets `premultipliedAlpha: true`. With Three's default of
  `false`, its alpha applies twice and it draws too dark. `Surface.Mesh` sets
  the flag on the material in its `material` slot for you.
- A custom `outputNode` returns its color through `premultipliedOutput`, for
  premultiplied linear color, or `encodedOutput`, for premultiplied color
  already in sRGB. Both come from `@petepetrash/munari`.
- A Surface capture samples as premultiplied color in the page's sRGB
  encoding. A material returns a sample through `encodedOutput`, or decodes it
  with `decodeSurfaceColor`, works in linear light, and returns the result
  through `premultipliedOutput`. A `colorNode` or a stock `map` multiplies it
  by alpha again, and translucent pixels draw darker than the page.
  `premultipliedAlpha: true` does not fix that.
- A material that samples the canvas, such as Three's transmission or a
  viewport-texture node, reads premultiplied sRGB. Divide out each sample's
  alpha and decode it from sRGB before using it, or it draws too bright. A
  finish with a `transmission` layer does this for you (decision #80).

Opaque materials need neither. Custom materials are TSL node materials, because
the renderer does not accept GLSL. [Decision #72](decisions.md) has the
measurements.

### A custom material on Surface.Mesh

The slot does not apply the capture to the material, so the material samples it
itself. Build it in a component that calls `useSurfaceNodes()`, return it with
`<primitive attach="material" />`, and pass the component as `material`:

```tsx
import { useEffect, useMemo } from 'react'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { uv, vec3, vec4 } from 'three/tsl'
import { Surface, applyCornerMask, decodeSurfaceColor, premultipliedOutput, useSurfaceNodes } from '@petepetrash/munari'

function TintMaterial() {
  const surface = useSurfaceNodes()
  const material = useMemo(() => {
    const m = new MeshBasicNodeMaterial({ transparent: true })
    const sample = decodeSurfaceColor(applyCornerMask(surface.map.sample(uv()), surface.radiusMask()))
    m.outputNode = premultipliedOutput(vec4(sample.rgb.mul(vec3(0.5, 1, 1)), sample.a))
    return m
  }, [surface])
  useEffect(() => () => material.dispose(), [material])
  return <primitive object={material} attach="material" />
}

<Surface.Root inScene={inScene}>
  <Surface.HTML><Card /></Surface.HTML>
  <Surface.Scene>
    <Surface.Mesh material={<TintMaterial />} />
  </Surface.Scene>
</Surface.Root>
```

`surface.map` is the capture, and `applyCornerMask` applies the Surface's
rounded corners as coverage: the lesser of the capture's alpha and
`surface.radiusMask()`. It takes the sample before decoding, because coverage
blends on encoded color. The tint halves red in linear light.

`surface.map.sample(uv)` reads the Surface's border box at uv 0..1. When the
root paints an outline or an outer box-shadow, the capture also holds that ink
in a pad around the box, and Munari draws the pad beside your material. The
texture's `repeat` and `offset` select the box, so keep them: a node built as
`texture(surface.map.value, uv)` skips them and stretches the whole padded
store over the mesh. Multiply your output by the material's opacity, for
example with `materialOpacity` from `three/tsl`, because Munari fades the pad
by that opacity too.

`useSurfaceNodes()`
and `useSurfaceTexture()` work only inside the component passed as `material`.

`material` also takes a material instance you own and dispose, such as
`material={tint}`. An instance cannot call `useSurfaceNodes()`, so one that
shows the capture builds its texture node from `useSurfaceTextureOf(handle)`,
which is `null` until the first upload.

For a lit slab, give the Surface a `finish` instead of a `material`, such as
`finish={{ color: null, roughness: 0.4 }}`. The canvas lights it. Under
`lighting="none"` your own lights under `SurfaceCanvas` do. A JSX tag such as `<meshBasicNodeMaterial />`
throws "is not part of the THREE namespace" until you register it with R3F's
`extend()`, so build the material as above instead.

### First draws and Surface.Prewarm

A `Surface.Mesh` in a `SurfaceCanvas`, and a `FrameSurface` given a
`presentation` requirement, first draw once their render pipelines are built.
Until then the content stays where it was. A shader that no browser cache
holds can take a few hundred milliseconds to build, and the content waits
that long to move into the scene.

To build them ahead, mount `Surface.Prewarm` in the `SurfaceCanvas` with
meshes that wear your presenters' materials:

```tsx
<SurfaceCanvas>
  <Surface.Prewarm onReady={() => setPrewarmed(true)}>
    <mesh>
      <planeGeometry />
      <TintMaterial />
    </mesh>
  </Surface.Prewarm>
  {/* Surfaces that mount later */}
</SurfaceCanvas>
```

The meshes are never drawn. Inside `Surface.Prewarm`, `useSurfaceNodes()`,
`useSurfaceTexture()` and `useFrameTexture()` return stand-in textures, so a
material component written for a `Surface.Mesh` works there unchanged.

A pipeline is reused only when everything three keys it by matches:

- the material's shader, blending and `side`
- the geometry's attributes
- `alpha`, which takes the same value as the presenters' `Surface.Mesh`

A `Surface.Mesh` with `alpha="opaque"` and rounded corners turns on `alphaToCoverage`,
so its stand-in material sets that too. `Surface.Prewarm` starts one build
per frame, asking for each next frame itself, and `onReady` fires once every build has finished. Keep
`Surface.Prewarm` mounted while a presenter may need its pipelines, because
three deletes a pipeline that nothing uses.

A stand-in material saves the presenter its pipeline, but not three's build of
the material itself. three builds each material instance on the main thread
the first time it draws or compiles it, and a second instance made from new
nodes builds again. The logo's letter material takes about 10 ms per build on
an M2 MacBook Pro, and its six letters mounting in one frame dropped it for
150-167 ms. To move that build off the first draw as well, create the
presenter's material before the presenter mounts, and give that same instance
to `Surface.Prewarm`, as the logo scene does (`logoPrewarm.tsx`).

Name each `uniformArray` with `setName`, using a name unique within its
material. three names an unnamed one by a number unique to each node, so two
instances of the same material get different shaders and cannot share a
pipeline. `npm run lint` rejects a `uniformArray` call not chained into
`.setName()` (`tsl/named-uniform-array`).

Outside a `SurfaceCanvas`, in an R3F `Canvas` of your own, `Surface.Mesh`
and `Surface.Prewarm` first render after Munari's scene
module loads. R3F's `Canvas` passes that wait to the page, so put a `Suspense`
boundary above the `Canvas`. Without one, the page stops committing updates
until the module arrives. A load that fails reaches the nearest error
boundary, and the next mount loads again.

## Renderer settings

`gl` passes options to the `WebGPURenderer` that `SurfaceCanvas` creates.
Two of them decide most of a canvas's GPU memory:

```tsx
<SurfaceCanvas gl={{ antialias: false, depth: false }}>
```

- `antialias` defaults to `true`. It smooths triangle edges by keeping 4 color
  and 4 depth samples per pixel. On WebGPU, those buffers take 32 bytes per
  canvas pixel, about 160 MB for a full-window canvas at 1440×900 and device
  pixel ratio 2. Turn it off when the canvas draws no visible triangle edges,
  such as a full-screen shader quad, or HTML on unrotated planes square to
  the camera.
- `depth` defaults to `true`. Turn it off when nothing on the canvas needs
  depth testing, such as a single mesh or transparent layers drawn in order.
  With `antialias` on, it saves half of those 32 bytes.

Three 0.186.1 ignores `antialias` on its WebGL 2 fallback, so a browser without
WebGPU draws aliased edges either way
([three.js#34947](https://github.com/mrdoob/three.js/issues/34947)).

## A renderer your app creates

three's `WebGPURenderer` runs its own `requestAnimationFrame` loop from
`init()` until `dispose()`, even when nothing draws. On a page at rest that
loop costs 60 callbacks a second per renderer. `SurfaceCanvas` stops it for
its own renderer. For a renderer your app creates, take its frames from
`@petepetrash/munari/advanced`:

```ts
import { takeRendererFrames } from '@petepetrash/munari/advanced'
import { WebGPURenderer } from 'three/webgpu'

const renderer = new WebGPURenderer({ canvas })
await renderer.init()
const frames = takeRendererFrames(renderer)

function draw() {
  frames?.step()
  renderer.render(scene, camera)
}

// When the canvas goes away:
frames?.release()
renderer.dispose()
```

`step()` advances the renderer's frame: its frame id, the time TSL's `time`
reads, the per-frame info reset, and any loop set with `setAnimationLoop`.
Call it once before each frame you draw. TSL's `deltaTime` then spans the
time since the last drawn frame, which after a rest is the whole rest.
`release()` restarts three's own loop.

`takeRendererFrames` throws on a renderer that has not initialized, on one a
WebXR session is drawing, and on one whose frames are already taken. It
relies on a private part of three 0.186. On a three without it, it returns
null and three keeps its loop
([decision #87](decisions/canvas-frames.md#87)).
