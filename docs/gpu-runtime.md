# The `/gpu` runtime

`@petepetrash/munari/gpu` draws Surfaces with WebGPU directly, without Three.js.
Install it as the [README](../README.md#install) shows.

Use `@petepetrash/munari/gpu` when your effects live on a WebGPU overlay
without a Three.js scene graph:

```tsx
import { Surface, SurfaceCanvas, supportsCapture } from '@petepetrash/munari/gpu'
import { foilManifest } from './materials/foil.material.gen'
import '@petepetrash/munari/style.css'
```

For a scrolling panel, put `<SurfaceCanvas>` inside the element with `overflow: auto`
and wrap the headings and material cards together.

The canvas covers the viewport and `overscan` px around it, 320 by default. A
Surface that follows its page slot gets its GPU resources within 640 px of the
viewport and gives them up beyond 960 px. `overscan={-1}` turns both off
([decision #86](decisions/canvas-frames.md#86)).

`SurfaceCanvas.onReady` reports renderer startup. Use `Surface.onPresentationChange`
to observe a handoff. `Surface.onStatusChange` also reports why a requested
handoff is waiting or staying on the page. Branch on `status.reason`, a refusal
the author has to fix, or `status.waitingFor`, a wait that ends on its own. Use
`formatSurfaceStatusReason` for display. `useSurfaceBrowserRefusal()` reports, for the whole page, a refusal that the visitor's browser causes for any mounted Surface, as opposed to one the page's content causes. See the [fallback guide](native-fallback.md).

- `<Surface refresh="auto" | "manual" | "live" liveFallback="freeze" | "page" refreshKey={...} bleed={px} />`
  controls when captured DOM repaints (`'auto'` default repaints on input,
  layout, and subtree mutations; `refreshKey` triggers an explicit capture
  repaint; `liveFallback="page"` keeps live/video cards on native page DOM when
  snapDOM cannot follow live frames; `bleed` expands the quad apron beyond the
  content box), and `<SurfaceCanvas softwareRendering="page" | "allow" />` keeps
  content on plain DOM on software GPUs by default (`'allow'` opts software CI
  runners in).
- `<Surface renderOrder={n}>` stacks a Surface among the others on its canvas.
  A higher value draws later, on top, and pointer input follows the draw order
  ([decision #102](decisions/gpu.md#102)).
- `<Surface shadow={{ fadeCssShadow: true }}>` fades the root's CSS box-shadow
  out as the card rises, while the cast shadow fades in. It is off by default
  ([decision #103](decisions/shadows.md#103)).
- `<Surface segments={[columns, rows]}>` sets the mesh that `onFrame`'s
  `ctx.deform` bends. Each axis is a count of equal cells, or the cuts between
  cells as fractions of the box side, so short cells go only where a bend is
  tight ([decision #109](decisions/surface-mesh.md#109)). `ctx.deform` takes
  points in content pixels ([decision #35](decisions/input.md#35)).
- An `onFrame` that throws costs only its own Surface that frame. The error
  goes to `reportError`, and the canvas's other Surfaces still draw.
- `<SurfaceReveal maxWaitMs={ms} contentKey={key} keepPrevious>` shows a
  section's HTML on the frame its Surfaces first draw. With `keepPrevious`, the
  content it replaces stays on screen until then
  ([decision #108](decisions/reveal.md#108)). `className` and `style` place
  the section; `contentClassName` and `contentStyle` lay out its children.
- `<Surface pointerRoute="auto">`, the default, lets the browser hit-test the
  real element while the Surface's pose is planar, faces the camera, is on
  screen and is not covered, tilted poses included, and relays input otherwise. `'relay'` always relays
  ([decision #39](decisions/input.md#39)).
- `<Surface resolution="auto">`, the default, captures one texel per device
  pixel its slot covers: the device scale times any ancestor `scale()`, on the
  larger axis. It follows zoom, display and ancestor scale changes. `useSurfaceDevicePixelRatio()` reads that
  scale in a component.
- `screenToPlane(clientX, clientY, viewport, z, out)` maps a client point onto
  the scene plane `z`, and `planeToScreen(point, viewport)` maps back. The
  scene's origin is the centre of the canvas, so both take the canvas's client
  rect: `ctx.viewport` in `onFrame`, or `getCanvasViewport(canvasId)` in a
  pointer handler, which reads the rect when called and is `null` until the
  canvas has a renderer. The root entry exports the same function
  ([decision #121](decisions/density.md#121)).
- `matchDomPose(rect, viewport, size)` returns the pose that draws a Surface
  of `size` CSS px exactly over `rect`, any element's client rect, on the
  canvas that `viewport` describes. `placement="match-dom"` poses a Surface
  over its own page slot with it. A manual placement, or a Surface with no page
  slot, passes the rect of the element it stands in for.
- `createDynamicManifestDriver(manifest, slots, options?)` binds runtime dynamic DOM,
  data, or external video textures (`kind: 'external-texture'` via
  `device.importExternalTexture()`, imported per draw task for
  `texture_external` + `textureSampleBaseClampToEdge()`, with optional
  `fallback` matching `needsBackdrop`, `sampleViewFormat`, and vertex
  attributes when a frame is unavailable; custom offscreen passes on
  `<SurfaceCanvas onReady={renderer => ...}>` call
  `importExternalVideoTexture(renderer.device, video)` — or guard
  `readyState >= 2 && videoWidth > 0 && videoHeight > 0` + `try/catch` around raw
  `importExternalTexture` — in the task they submit) alongside static TypeGPU
  manifests. A shader that reads its video several times per pixel uses
  `kind: 'video-copy'` instead: the slot copies each new video frame once into
  an `rgba8unorm` texture and binds it as `texture_2d<f32>`, read with
  `textureSampleLevel()`, with the same colors, orientation and fallbacks.
  A `kind: 'surface-texture'` slot binds a Surface's lent capture (below) and,
  with `boxUniform`, writes the capture's `boxRect()` into that 4-float custom
  uniform each time it builds the bindings. The driver's values then leave that
  field out, so `onFrame` needs no box bookkeeping.
- `<Surface textureRef={ref} drawInScene={false}>` shows one Surface's capture
  inside another material's draw. `ref.current.getView(renderer)` returns the
  capture's texture view, or `null` before its first upload.
  `ref.current.boxRect()` says where the box lies in that texture, since a pad
  or an earlier paint can make the texture larger than the box. A
  `createDynamicManifestDriver` slot of `kind: 'surface-texture'` takes the
  ref and binds both. With `drawInScene={false}`
  the Surface draws nothing itself: the draws that sample its texture present
  it. When no draw samples it any more, because each sampling Surface left
  the canvas, landed, or drew without the texture, the page shows it again.
  Changing `drawInScene` also shows the page again, at the canvas's next
  frame, then lifts the Surface in the new mode. A sampling material reads
  the texture in every draw that shows it, and must not write color while
  the Surface lifts
  ([decision #95](decisions/sampled-surfaces.md#95)).
- A scroll moves a `/gpu` canvas without a draw. A Surface redraws on scroll
  only when its draw reads the canvas's position. The only frame uniform that
  changes then is `keyPos`, the key light's position relative to the canvas.
  `munari compile` records whether a shader reads it as
  `readsKeyLightPosition`, and a manifest or material without the flag counts
  as reading it. An `onFrame` reads the position through `ctx.viewport.left`
  or `top`, `ctx.pageRect` or `ctx.snapPose`. `ctx.basePose` and `ctx.pose`
  are measured from the canvas, so a scroll leaves them unchanged.
  `gate:gpu-scroll-sync` counts the frames each kind draws.
- Moving a `createSurfaceLight()` key redraws a canvas only when one of its
  Surfaces draws with a shader that reads the key light: a finish, a shadow,
  or a material whose WGSL reads the frame's `keyPos` or `keySize`.
  `munari compile` records the last as `readsKeyLight`, and a manifest or
  material without the flag counts as reading it. `onFrame` is not handed the
  light, so an `onFrame` alone does not redraw on a light move.
- `createRestClock()` and `useRestClock(clock)` rest ambient motion, as on
  the root entry ([decision #88](decisions/canvas-frames.md#88)). The clock's
  time slows to a stop 5 s after the last input. `useRestClock`, called inside
  a `/gpu` `SurfaceCanvas`, keeps that canvas drawing every frame until the
  clock rests. Motion on the page, such as a readout inside a Surface, needs
  only the clock: each change repaints the Surface, which asks for its own
  frame.
- `npx munari init`, `munari list`, `munari add <name>`, `munari compile`, and
  `munari check --deep` vendor any of the 14 starter shaders (`foil`,
  `flight-card`, `fisheye-lens`, `glass-refract`, `lacquer-ltc`, `veil-band`,
  `selection-bead`, `suck-copy`, and physical finishes) and compile custom
  `*.material.ts` shaders into zero-dep `*.material.gen.ts` manifests.

## ElementSurface

`ElementSurface` draws a copy of an element you already render, in the
element's own place, through a `/gpu` material. By default it is exclusive:
once the scene draws the copy, the element keeps its layout but is hidden,
inert and hidden from assistive technology. When the Surface lands, is lost
or unmounts, the element gets back its own visibility, opacity, inert,
aria-hidden and focus. With `exclusive={false}` the element stays visible and
interactive, and the canvas draws over it.

```tsx
import { useState } from 'react'
import { ElementSurface, SurfaceCanvas } from '@petepetrash/munari/gpu'
import { glowManifest } from './glow.material.gen'

export function Article() {
  const [article, setArticle] = useState<HTMLElement | null>(null)
  return (
    <SurfaceCanvas id="article">
      <article ref={setArticle}>Selectable, editable content</article>
      <ElementSurface canvasId="article" element={article} inScene material={glowManifest} />
    </SurfaceCanvas>
  )
}
```

It takes the `/gpu` Surface props except `children`, `size` and the
pointer props. The copy takes no input, and neither does a hidden element:
its links, buttons and fields are inert, and its focusable regions and
editable blocks take no focus. While the element is hidden, the
copy's other text stands in for it for selection and find-in-page, so a
button's label or a link's text in it is out of their reach until it shows. The plane is the element's border box rounded out to
whole device pixels, so `ctx.size` in `onFrame` can exceed the box by up to
one device pixel, and `ctx.pageRect` is where that plane lies on the page.
`refresh` says what the copy follows: every mutation by default, only user
input with `'manual'`, and running animations too with `'live'`. `refreshKey`
rebuilds it. `exclude` leaves out a subtree by selector. After the element
changes, the scene keeps the last finished copy until a newer one finishes, and
`status.copyBehind` is true until the scene draws it.

The library never gives the element a layer. With `will-change: transform`,
Chrome on Linux and Windows paints its text the way the copy is drawn
([authoring](authoring.md#the-page-slot-is-a-layer) says what the layer costs).
Put the element and the canvas in the same scroll container. An element in a
scroller the canvas does not scroll with, a rotated or skewed element, and an
element under opacity, a filter, a blend, a mask or a clip the canvas does not
share are refused: `onStatusChange` reports `'placement-scroll'`,
`'placement-transform'` or `'placement-effect'`, and nothing is drawn.
Content an element copy cannot hold is refused with the codes in
[Element capture](element-capture.md).
